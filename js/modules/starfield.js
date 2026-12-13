/* =========================================================
   starfield.js — 3D 星空引擎（three.js）
   ---------------------------------------------------------
   · 每一颗星星 = 一位被感谢的人
   · 按名字首字聚成星座枝干，枝干之间用淡线连成星图
   · 星星在顶点着色器里持续闪烁（twincke）
   · 鼠标 / 手指拖动旋转视角，滚轮缩放
   · 点击星星触发选中事件，回调交给 thanks.js 渲染人物卡片
   ========================================================= */
(function () {
    'use strict';

    const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
    const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let enginePromise = null;

    /* three.js 以 ES Module 形式按需加载，避免阻塞首屏 */
    function loadEngine() {
        if (!enginePromise) {
            enginePromise = Promise.all([
                import('../vendor/three.module.js'),
                import('../vendor/OrbitControls.js')
            ]).then(([three, orbit]) => ({
                THREE: three,
                OrbitControls: orbit.OrbitControls
            })).catch((error) => {
                enginePromise = null;
                throw error;
            });
        }
        return enginePromise;
    }

    /* ---------------- 星星着色器 ---------------- */
    const STAR_VERTEX = `
        attribute float aPhase;
        attribute float aSize;
        attribute float aFlag;
        uniform float uTime;
        uniform float uScale;
        varying float vTwinkle;
        varying float vFlag;

        void main() {
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            float twinkle = 0.55 + 0.45 * sin(uTime * 1.7 + aPhase * 6.2831853);
            float boost = aFlag > 1.5 ? 2.05 : (aFlag > 0.5 ? 1.48 : 1.0);
            vTwinkle = twinkle;
            vFlag = aFlag;
            gl_PointSize = aSize * boost * uScale * (320.0 / max(1.0, -mvPosition.z)) * (0.78 + 0.34 * twinkle);
            gl_Position = projectionMatrix * mvPosition;
        }
    `;

    const STAR_FRAGMENT = `
        varying float vTwinkle;
        varying float vFlag;

        void main() {
            vec2 uv = gl_PointCoord - vec2(0.5);
            float dist = length(uv);
            if (dist > 0.5) discard;
            float core = 1.0 - smoothstep(0.04, 0.5, dist);
            float halo = pow(core, 2.6);
            vec3 warm = vec3(1.0, 0.84, 0.52);
            vec3 cool = vec3(0.66, 0.80, 1.0);
            vec3 color = mix(cool, warm, vTwinkle);
            float alpha = halo * (0.42 + 0.58 * vTwinkle);
            if (vFlag > 1.5) {
                color = mix(color, vec3(1.0, 0.93, 0.72), 0.62);
                alpha = min(1.0, alpha * 1.55 + 0.22);
            }
            gl_FragColor = vec4(color, alpha);
        }
    `;

    /* ---------------- 工具 ---------------- */
    function randomSeed(index) {
        const x = Math.sin(index * 12.9898 + 78.233) * 43758.5453;
        return x - Math.floor(x);
    }

    function makeHaloTexture(THREE) {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        gradient.addColorStop(0, 'rgba(255, 236, 186, 0.95)');
        gradient.addColorStop(0.25, 'rgba(255, 206, 122, 0.55)');
        gradient.addColorStop(0.6, 'rgba(255, 190, 90, 0.16)');
        gradient.addColorStop(1, 'rgba(255, 190, 90, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, size, size);
        const texture = new THREE.Texture(canvas);
        texture.needsUpdate = true;
        return texture;
    }

    function makeLabelTexture(THREE, name) {
        const text = String(name || '').slice(0, 8);
        const width = 320;
        const height = 84;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, width, height);
        ctx.font = '600 44px "Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(8, 10, 24, 0.85)';
        ctx.shadowBlur = 10;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.fillText(text, width / 2, height / 2);
        const texture = new THREE.Texture(canvas);
        texture.needsUpdate = true;
        return texture;
    }

    /* =========================================================
       Starfield
       ========================================================= */
    class Starfield {
        constructor(THREE, OrbitControls, options) {
            this.THREE = THREE;
            this.options = options || {};
            this.canvas = this.options.canvas;
            this.people = this.options.people || [];
            this.onSelect = this.options.onSelect || function () {};
            this.onHover = this.options.onHover || function () {};

            this.elapsed = 0;
            this.visible = true;
            this.selectedIndex = -1;
            this.hoverIndex = -1;
            this.showAllLabels = false;
            this.focusTarget = null;
            this.labels = new Map();
            this.starPositions = [];
            this._raf = 0;
            this._resumeTimer = 0;
            this._pointerDown = null;
            this._clock = new THREE.Clock();

            this._initRenderer();
            this._initScene();
            this._buildBackground();
            this._buildConstellation();
            this._buildHalo();
            this._updateLabelVisibility();
            this._bindEvents();
            this._resize();

            this._loop = this._loop.bind(this);
            this._raf = requestAnimationFrame(this._loop);
        }

        /* ---------------- 渲染器 / 相机 ---------------- */
        _initRenderer() {
            const THREE = this.THREE;
            this.renderer = new THREE.WebGLRenderer({
                canvas: this.canvas,
                antialias: true,
                alpha: true,
                powerPreference: 'high-performance'
            });
            this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
            this.renderer.setClearColor(0x000000, 0);
        }

        _initScene() {
            const THREE = this.THREE;
            const OrbitControls = this.options.OrbitControls;
            this.scene = new THREE.Scene();
            this.camera = new THREE.PerspectiveCamera(52, 1, 0.1, 4000);
            this.camera.position.set(0, 34, 215);

            this.controls = new OrbitControls(this.camera, this.canvas);
            this.controls.enableDamping = true;
            this.controls.dampingFactor = 0.06;
            this.controls.enablePan = false;
            this.controls.minDistance = 70;
            this.controls.maxDistance = 560;
            this.controls.rotateSpeed = 0.6;
            this.controls.zoomSpeed = 0.85;
            this.controls.autoRotate = !REDUCED_MOTION;
            this.controls.autoRotateSpeed = 0.42;
            this.controls.target.set(0, 0, 0);
        }

        /* ---------------- 背景尘埃 ---------------- */
        _buildBackground() {
            const THREE = this.THREE;
            const count = 1400;
            const positions = new Float32Array(count * 3);
            const phases = new Float32Array(count);
            const sizes = new Float32Array(count);
            const flags = new Float32Array(count);

            for (let i = 0; i < count; i++) {
                const radius = 520 + randomSeed(i + 7) * 900;
                const theta = randomSeed(i + 31) * Math.PI * 2;
                const phi = Math.acos(2 * randomSeed(i + 97) - 1);
                positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
                positions[i * 3 + 1] = radius * Math.cos(phi) * 0.6;
                positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
                phases[i] = randomSeed(i + 151);
                sizes[i] = 1.6 + randomSeed(i + 211) * 2.4;
                flags[i] = 0;
            }

            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
            geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
            geometry.setAttribute('aFlag', new THREE.BufferAttribute(flags, 1));

            this.dustMaterial = new THREE.ShaderMaterial({
                uniforms: {
                    uTime: { value: 0 },
                    uScale: { value: this.renderer.getPixelRatio() }
                },
                vertexShader: STAR_VERTEX,
                fragmentShader: STAR_FRAGMENT,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending
            });

            this.dust = new THREE.Points(geometry, this.dustMaterial);
            this.dust.frustumCulled = false;
            this.scene.add(this.dust);
        }

        /* ---------------- 星座（人 → 星） ---------------- */
        _buildConstellation() {
            const THREE = this.THREE;
            const people = this.people;
            if (!people.length) return;

            /* 按名字首字分组，形成星座枝干 */
            const groups = new Map();
            people.forEach((person, index) => {
                const raw = String(person.name || '').trim();
                const key = raw ? raw.charAt(0) : '·';
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(index);
            });

            const branchKeys = Array.from(groups.keys());
            const branchCount = branchKeys.length || 1;
            const hubRadius = 92;
            const positions = [];
            const phases = [];
            const sizes = [];
            const flags = [];
            const lineVertices = [];
            const hubPositions = [];

            const root = new THREE.Vector3(0, 0, 0);

            branchKeys.forEach((key, branchIndex) => {
                /* 斐波那契球面均匀分布，避免枝干挤在一起 */
                const y = 1 - ((branchIndex + 0.5) / branchCount) * 2;
                const ring = Math.sqrt(Math.max(0, 1 - y * y));
                const theta = GOLDEN_ANGLE * branchIndex;
                const direction = new THREE.Vector3(Math.cos(theta) * ring, y, Math.sin(theta) * ring).normalize();
                const hub = direction.clone().multiplyScalar(hubRadius);
                hubPositions.push(hub);
                lineVertices.push(root.x, root.y, root.z, hub.x, hub.y, hub.z);

                /* 枝干平面基向量，让叶子围绕 hub 铺开 */
                const tangent = new THREE.Vector3(0, 1, 0).cross(direction);
                if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
                tangent.normalize();
                const bitangent = new THREE.Vector3().crossVectors(direction, tangent).normalize();

                const members = groups.get(key);
                members.forEach((personIndex, leafIndex) => {
                    const angle = leafIndex * GOLDEN_ANGLE + branchIndex * 0.4;
                    const spread = 30 + 20 * Math.sqrt(leafIndex + 0.6);
                    const depth = (randomSeed(personIndex + 401) - 0.5) * 26;
                    const position = hub.clone()
                        .addScaledVector(tangent, Math.cos(angle) * spread)
                        .addScaledVector(bitangent, Math.sin(angle) * spread)
                        .addScaledVector(direction, depth);

                    positions.push(position.x, position.y, position.z);
                    phases.push(randomSeed(personIndex + 17));
                    sizes.push(11 + randomSeed(personIndex + 53) * 7);
                    flags.push(0);
                    lineVertices.push(hub.x, hub.y, hub.z, position.x, position.y, position.z);
                });
            });

            this.starPositions = new Float32Array(positions);

            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.BufferAttribute(this.starPositions, 3));
            geometry.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(phases), 1));
            geometry.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(sizes), 1));
            this.flagArray = new Float32Array(flags);
            geometry.setAttribute('aFlag', new THREE.BufferAttribute(this.flagArray, 1));

            this.starMaterial = new THREE.ShaderMaterial({
                uniforms: {
                    uTime: { value: 0 },
                    uScale: { value: this.renderer.getPixelRatio() }
                },
                vertexShader: STAR_VERTEX,
                fragmentShader: STAR_FRAGMENT,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending
            });

            this.stars = new THREE.Points(geometry, this.starMaterial);
            this.stars.frustumCulled = false;
            this.scene.add(this.stars);

            /* 枝干连线 */
            const lineGeometry = new THREE.BufferGeometry();
            lineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(lineVertices, 3));
            this.lines = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({
                color: 0x8fb3ff,
                transparent: true,
                opacity: 0.16,
                depthWrite: false,
                blending: THREE.AdditiveBlending
            }));
            this.lines.frustumCulled = false;
            this.scene.add(this.lines);
        }

        /* ---------------- 选中光晕 ---------------- */
        _buildHalo() {
            const THREE = this.THREE;
            this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
                map: makeHaloTexture(this.THREE),
                transparent: true,
                depthWrite: false,
                depthTest: false,
                blending: THREE.AdditiveBlending
            }));
            this.halo.scale.set(30, 30, 1);
            this.halo.visible = false;
            this.halo.renderOrder = 3;
            this.scene.add(this.halo);
        }

        /* ---------------- 交互 ---------------- */
        _bindEvents() {
            const canvas = this.canvas;

            this._onPointerDown = (event) => {
                this._pointerDown = { x: event.clientX, y: event.clientY, time: Date.now() };
            };

            this._onPointerUp = (event) => {
                if (!this._pointerDown) return;
                const moved = Math.hypot(event.clientX - this._pointerDown.x, event.clientY - this._pointerDown.y);
                const elapsed = Date.now() - this._pointerDown.time;
                this._pointerDown = null;
                if (moved > 6 || elapsed > 600) return;
                const index = this._pick(event.clientX, event.clientY);
                if (index >= 0) this.select(index);
            };

            this._onPointerMove = (event) => {
                if (event.pointerType === 'touch') return;
                const index = this._pick(event.clientX, event.clientY);
                if (index === this.hoverIndex) return;
                this.hoverIndex = index;
                this.canvas.style.cursor = index >= 0 ? 'pointer' : 'grab';
                this._updateFlags();
                this._updateLabelVisibility();
                this.onHover(index >= 0 ? this.people[index] : null, index);
            };

            this._onPointerLeave = () => {
                if (this.hoverIndex === -1) return;
                this.hoverIndex = -1;
                this._updateFlags();
                this._updateLabelVisibility();
                this.onHover(null, -1);
            };

            canvas.addEventListener('pointerdown', this._onPointerDown);
            canvas.addEventListener('pointerup', this._onPointerUp);
            canvas.addEventListener('pointermove', this._onPointerMove);
            canvas.addEventListener('pointerleave', this._onPointerLeave);

            this.controls.addEventListener('start', () => {
                this.controls.autoRotate = false;
                this.focusTarget = null;
                window.clearTimeout(this._resumeTimer);
            });
            this.controls.addEventListener('end', () => {
                window.clearTimeout(this._resumeTimer);
                this._resumeTimer = window.setTimeout(() => {
                    if (!REDUCED_MOTION) this.controls.autoRotate = true;
                }, 4200);
            });

            this._resizeObserver = new ResizeObserver(() => this._resize());
            this._resizeObserver.observe(this.canvas.parentElement || this.canvas);

            this._intersection = new IntersectionObserver((entries) => {
                this.visible = entries.some((entry) => entry.isIntersecting);
            }, { threshold: 0 });
            this._intersection.observe(this.canvas);

            document.addEventListener('visibilitychange', () => {
                this.visible = !document.hidden;
            });
        }

        /* 像素级拾取：把射线到星星的距离换算成屏幕像素 */
        _pick(clientX, clientY) {
            if (!this.stars || !this.starPositions.length) return -1;
            const THREE = this.THREE;
            const rect = this.canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return -1;

            const ndc = new THREE.Vector2(
                ((clientX - rect.left) / rect.width) * 2 - 1,
                -((clientY - rect.top) / rect.height) * 2 + 1
            );
            this.raycaster = this.raycaster || new THREE.Raycaster();
            this.raycaster.setFromCamera(ndc, this.camera);
            const ray = this.raycaster.ray;

            let bestIndex = -1;
            let bestScore = Infinity;
            const vertex = new THREE.Vector3();
            for (let i = 0; i < this.people.length; i++) {
                vertex.fromArray(this.starPositions, i * 3);
                const distanceSq = ray.distanceSqToPoint(vertex);
                if (distanceSq > 900) continue;
                const along = vertex.clone().sub(ray.origin).dot(ray.direction);
                if (along <= 0) continue;
                const worldPerPixel = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * along) / rect.height;
                const pixels = Math.sqrt(distanceSq) / Math.max(worldPerPixel, 0.0001);
                if (pixels < 30 && pixels < bestScore) {
                    bestScore = pixels;
                    bestIndex = i;
                }
            }
            return bestIndex;
        }

        select(index) {
            if (index < 0 || index >= this.people.length) return;
            const THREE = this.THREE;
            this.selectedIndex = index;
            this._updateFlags();
            this._updateLabelVisibility();

            const position = new THREE.Vector3().fromArray(this.starPositions, index * 3);
            this.halo.position.copy(position);
            this.halo.visible = true;
            this.focusTarget = position.clone();
            this.onSelect(this.people[index], index);
        }

        clearSelection() {
            this.selectedIndex = -1;
            this.halo.visible = false;
            this._updateFlags();
            this._updateLabelVisibility();
        }

        _updateFlags() {
            if (!this.flagArray) return;
            this.flagArray.fill(0);
            if (this.hoverIndex >= 0) this.flagArray[this.hoverIndex] = 1;
            if (this.selectedIndex >= 0) this.flagArray[this.selectedIndex] = 2;
            const attribute = this.stars.geometry.getAttribute('aFlag');
            attribute.needsUpdate = true;
        }

        /* ---------------- 名字标签 ---------------- */
        _ensureLabel(index) {
            if (this.labels.has(index)) return this.labels.get(index);
            const THREE = this.THREE;
            const person = this.people[index];
            const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
                map: makeLabelTexture(THREE, person && person.name),
                transparent: true,
                depthWrite: false,
                depthTest: false,
                opacity: 0
            }));
            sprite.scale.set(34, 8.9, 1);
            sprite.renderOrder = 4;
            sprite.visible = false;
            sprite.userData.index = index;
            const position = new THREE.Vector3().fromArray(this.starPositions, index * 3);
            sprite.position.set(position.x, position.y - 13, position.z);
            this.scene.add(sprite);
            this.labels.set(index, sprite);
            return sprite;
        }

        _updateLabelVisibility() {
            const showAll = this.showAllLabels || this.people.length <= 40;
            const needed = new Set();
            if (showAll) {
                for (let i = 0; i < this.people.length; i++) needed.add(i);
            }
            if (this.selectedIndex >= 0) needed.add(this.selectedIndex);
            if (this.hoverIndex >= 0) needed.add(this.hoverIndex);

            this.labels.forEach((sprite, index) => {
                if (!needed.has(index)) sprite.visible = false;
            });
            needed.forEach((index) => {
                const sprite = this._ensureLabel(index);
                sprite.visible = true;
            });
        }

        setLabelsVisible(visible) {
            this.showAllLabels = !!visible;
            this._updateLabelVisibility();
        }

        resetView() {
            const THREE = this.THREE;
            this.focusTarget = null;
            this.camera.position.set(0, 34, 215);
            this.controls.target.set(0, 0, 0);
            this.controls.update();
        }

        /* ---------------- 尺寸 ---------------- */
        _resize() {
            const parent = this.canvas.parentElement;
            if (!parent) return;
            const width = parent.clientWidth;
            const height = parent.clientHeight;
            if (!width || !height) return;
            this.renderer.setSize(width, height, false);
            this.camera.aspect = width / height;
            this.camera.updateProjectionMatrix();
            const scale = this.renderer.getPixelRatio();
            if (this.starMaterial) this.starMaterial.uniforms.uScale.value = scale;
            if (this.dustMaterial) this.dustMaterial.uniforms.uScale.value = scale;
        }

        /* ---------------- 主循环 ---------------- */
        _loop() {
            this._raf = requestAnimationFrame(this._loop);
            const delta = Math.min(this._clock.getDelta(), 0.05);
            this.elapsed += delta;
            if (!this.visible || document.hidden) return;

            if (this.starMaterial) this.starMaterial.uniforms.uTime.value = this.elapsed;
            if (this.dustMaterial) this.dustMaterial.uniforms.uTime.value = this.elapsed;

            if (this.focusTarget) {
                this.controls.target.lerp(this.focusTarget, 0.06);
            }

            this.controls.update();

            this.labels.forEach((sprite, index) => {
                const target = !sprite.visible ? 0 : (index === this.selectedIndex ? 1 : 0.82);
                sprite.material.opacity += (target - sprite.material.opacity) * 0.16;
            });

            if (this.halo.visible) {
                const pulse = 1 + Math.sin(this.elapsed * 3.1) * 0.16;
                this.halo.scale.set(30 * pulse, 30 * pulse, 1);
            }

            this.renderer.render(this.scene, this.camera);
        }

        destroy() {
            cancelAnimationFrame(this._raf);
            window.clearTimeout(this._resumeTimer);
            if (this._resizeObserver) this._resizeObserver.disconnect();
            if (this._intersection) this._intersection.disconnect();
            if (this.renderer) this.renderer.dispose();
        }
    }

    /* =========================================================
       对外接口
       ========================================================= */
    window.StarfieldModule = {
        async init(options) {
            const { THREE, OrbitControls } = await loadEngine();
            return new Starfield(THREE, OrbitControls, Object.assign({}, options, { OrbitControls }));
        }
    };
})();

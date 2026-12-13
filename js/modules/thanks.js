/* =========================================================
   thanks.js — 感谢栏：3D 星空 + 感谢名单
   ---------------------------------------------------------
   名单文件：thank/thank.svc（优先）或 thank/thank.csv
   CSV 格式：name,data,say
     name —— 姓名
     data —— base64 编码后的 QQ 号
     say  —— 留下的一句话
   头像来源：解密 data 得到 QQ 号后调用 QQ 头像接口
   ========================================================= */
(function () {
    'use strict';

    /* 没有名单文件时展示的示例数据 */
    const DEMO_PEOPLE = [
        { name: '张三', data: 'MTIzNDU2Nzg=', say: '谢谢你一直陪着我' },
        { name: '李四', data: 'ODc2NTQzMjE=', say: '祝你前程似锦' }
    ];

    const AVATAR_SOURCES = (qq, size) => [
        `https://q.qlogo.cn/headimg_dl?dst_uin=${encodeURIComponent(qq)}&spec=${size}&t=${Date.now()}`,
        `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=${size}`
    ];

    /* ---------- base64 → QQ 号 ---------- */
    function decodeQQ(raw) {
        const value = String(raw == null ? '' : raw).trim();
        if (!value) return '';
        if (/^\d+$/.test(value)) return value;

        let b64 = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';

        try {
            const binary = atob(b64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            const text = new TextDecoder('utf-8').decode(bytes);
            const digits = text.match(/\d{5,11}/);
            if (digits) return digits[0];
            return text.replace(/\D/g, '');
        } catch (error) {
            const digits = value.match(/\d{5,11}/);
            return digits ? digits[0] : '';
        }
    }

    /* ---------- CSV 解析（支持引号、逗号、换行） ---------- */
    function parseCSV(text) {
        const source = String(text || '').replace(/^\uFEFF/, '');
        const rows = [];
        let row = [];
        let field = '';
        let quoted = false;

        for (let i = 0; i < source.length; i++) {
            const char = source[i];
            if (quoted) {
                if (char === '"') {
                    if (source[i + 1] === '"') { field += '"'; i++; }
                    else quoted = false;
                } else {
                    field += char;
                }
                continue;
            }
            if (char === '"') { quoted = true; continue; }
            if (char === ',') { row.push(field); field = ''; continue; }
            if (char === '\n' || char === '\r') {
                if (char === '\r' && source[i + 1] === '\n') i++;
                row.push(field);
                field = '';
                if (row.length > 1 || row[0] !== '') rows.push(row);
                row = [];
                continue;
            }
            field += char;
        }
        if (field !== '' || row.length) {
            row.push(field);
            if (row.length > 1 || row[0] !== '') rows.push(row);
        }

        if (!rows.length) return [];

        const header = rows[0].map((cell) => cell.trim().toLowerCase());
        const hasHeader = header.includes('name') && (header.includes('data') || header.includes('say'));
        const body = hasHeader ? rows.slice(1) : rows;

        const people = [];
        body.forEach((cells) => {
            const name = String(cells[0] || '').trim();
            const data = String(cells[1] || '').trim();
            const say = String(cells[2] || '').trim();
            if (!name && !say) return;
            people.push({
                name: name || '无名氏',
                data,
                say,
                qq: decodeQQ(data)
            });
        });
        return people;
    }

    /* ---------- 读取名单 ---------- */
    async function loadPeople() {
        const urls = (window.APP_CONFIG && window.APP_CONFIG.THANK_DATA_URLS)
            || ['./thank/thank.svc', './thank/thank.csv', './thank.svc', './thank.csv'];

        for (const url of urls) {
            try {
                const response = await fetch(url, { cache: 'no-cache' });
                if (!response.ok) continue;
                const text = await response.text();
                const people = parseCSV(text);
                if (people.length) {
                    return { people, source: url.replace(/^\.\//, ''), demo: false };
                }
            } catch (error) {
                /* 继续尝试下一个路径 */
            }
        }

        return {
            people: DEMO_PEOPLE.map((item) => ({
                name: item.name,
                data: item.data,
                say: item.say,
                qq: decodeQQ(item.data)
            })),
            source: '内置示例名单',
            demo: true
        };
    }

    /* =========================================================
       模块
       ========================================================= */
    window.ThanksModule = {
        init(containerId) {
            const container = document.getElementById(containerId);
            if (!container) return;

            container.innerHTML = `
                <div class="thanks-wrap">
                    <div class="glass-card thanks-hero">
                        <div class="section-title thanks-title">
                            <i class="fas fa-star" aria-hidden="true"></i>
                            <span>感谢栏</span>
                            <span class="thanks-flag"><i class="fas fa-certificate" aria-hidden="true"></i> 特别标注</span>
                        </div>
                        <p class="thanks-lead">
                            每一颗星星，都是一位陪我走过某段路的人。<br>
                            点击星星，就能看到 TA 的头像、名字，和留给我的那句话。
                        </p>
                        <div class="thanks-meta">
                            <div class="thanks-stat">
                                <strong id="thanksCount">--</strong>
                                <span>位被感谢的人</span>
                            </div>
                            <div class="thanks-stat">
                                <strong id="thanksSource">读取中</strong>
                                <span>名单来源</span>
                            </div>
                            <div class="thanks-hint">
                                <i class="fas fa-hand-pointer" aria-hidden="true"></i>
                                拖动旋转 · 滚轮缩放 · 点击星星查看留言
                            </div>
                        </div>
                    </div>

                    <div class="thanks-body">
                        <div class="glass-card thanks-stage" id="thanksStage">
                            <canvas id="thanksCanvas" aria-label="感谢名单 3D 星空"></canvas>
                            <div class="thanks-hud">
                                <button class="thanks-btn" id="thanksLabelsBtn" type="button" aria-pressed="false">
                                    <i class="fas fa-tag" aria-hidden="true"></i> 显示名字
                                </button>
                                <button class="thanks-btn" id="thanksRandomBtn" type="button">
                                    <i class="fas fa-shuffle" aria-hidden="true"></i> 随机一颗
                                </button>
                                <button class="thanks-btn" id="thanksResetBtn" type="button">
                                    <i class="fas fa-rotate" aria-hidden="true"></i> 重置视角
                                </button>
                            </div>
                            <div class="thanks-status" id="thanksStatus">
                                <span class="thanks-spinner" aria-hidden="true"></span>
                                正在点亮星空…
                            </div>
                        </div>

                        <aside class="glass-card thanks-panel" id="thanksPanel" aria-live="polite">
                            <div class="thanks-empty" id="thanksEmpty">
                                <i class="fas fa-hand-sparkles" aria-hidden="true"></i>
                                <p>点击任意一颗星星<br>看看 TA 留下的那句话</p>
                            </div>
                            <div class="thanks-person" id="thanksPerson" hidden>
                                <div class="thanks-avatar">
                                    <img id="thanksAvatar" alt="" />
                                    <span id="thanksAvatarFallback" aria-hidden="true"></span>
                                </div>
                                <div class="thanks-name" id="thanksName"></div>
                                <div class="thanks-say" id="thanksSay"></div>
                            </div>
                        </aside>
                    </div>
                </div>
            `;

            this._bindPanel();
            this._load();
        },

        /* ---------- 人物卡片 ---------- */
        _bindPanel() {
            this.avatarImg = document.getElementById('thanksAvatar');
            this.avatarFallback = document.getElementById('thanksAvatarFallback');
            this.nameEl = document.getElementById('thanksName');
            this.sayEl = document.getElementById('thanksSay');
            this.personEl = document.getElementById('thanksPerson');
            this.emptyEl = document.getElementById('thanksEmpty');
            this.statusEl = document.getElementById('thanksStatus');
            this.countEl = document.getElementById('thanksCount');
            this.sourceEl = document.getElementById('thanksSource');
        },

        _showPerson(person) {
            if (!person) return;
            this.emptyEl.hidden = true;
            this.personEl.hidden = false;

            this.nameEl.textContent = person.name || '无名氏';
            this.sayEl.textContent = person.say || '这位朋友没有留下文字，但ta依然重要。';

            const img = this.avatarImg;
            const fallback = this.avatarFallback;
            fallback.textContent = (person.name || '★').charAt(0);
            fallback.hidden = true;
            img.hidden = false;
            img.style.display = 'block';

            const sources = person.qq ? AVATAR_SOURCES(person.qq, 640) : [];
            let index = 0;
            img.onload = () => { fallback.hidden = true; };
            img.onerror = () => {
                index += 1;
                if (index < sources.length) {
                    img.src = sources[index];
                    return;
                }
                img.style.display = 'none';
                fallback.hidden = false;
            };
            if (sources.length) img.src = sources[0];
            else {
                img.style.display = 'none';
                fallback.hidden = false;
            }
        },

        /* ---------- 数据 + 星空 ---------- */
        async _load() {
            const { people, source, demo } = await loadPeople();

            this.countEl.textContent = people.length;
            this.sourceEl.textContent = source;
            this.sourceEl.title = source;

            if (demo) {
                this.statusEl.innerHTML = '<i class="fas fa-circle-info" aria-hidden="true"></i> 未找到 thank/thank.svc，当前显示示例名单';
                window.setTimeout(() => { this.statusEl.hidden = true; }, 4200);
            } else {
                this.statusEl.hidden = true;
            }

            const canvas = document.getElementById('thanksCanvas');
            const stage = document.getElementById('thanksStage');

            try {
                this.starfield = await window.StarfieldModule.init({
                    canvas,
                    people,
                    onSelect: (person) => this._showPerson(person)
                });
            } catch (error) {
                console.error('[Thanks] 3D 星空初始化失败', error);
                this.statusEl.hidden = false;
                this.statusEl.innerHTML = '<i class="fas fa-triangle-exclamation" aria-hidden="true"></i> 3D 星空加载失败，请确认浏览器支持 WebGL';
                return;
            }

            this._bindHud(stage);
        },

        _bindHud(stage) {
            const labelsBtn = document.getElementById('thanksLabelsBtn');
            const randomBtn = document.getElementById('thanksRandomBtn');
            const resetBtn = document.getElementById('thanksResetBtn');

            labelsBtn.addEventListener('click', () => {
                const next = !this.starfield.showAllLabels;
                this.starfield.setLabelsVisible(next);
                labelsBtn.classList.toggle('active', next);
                labelsBtn.setAttribute('aria-pressed', String(next));
            });

            randomBtn.addEventListener('click', () => {
                if (!this.starfield || !this.starfield.people.length) return;
                const total = this.starfield.people.length;
                let index = Math.floor(Math.random() * total);
                if (total > 1 && index === this.starfield.selectedIndex) {
                    index = (index + 1) % total;
                }
                this.starfield.select(index);
            });

            resetBtn.addEventListener('click', () => {
                if (this.starfield) this.starfield.resetView();
            });
        }
    };
})();

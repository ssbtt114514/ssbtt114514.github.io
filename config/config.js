// config/config.js - 全局配置
window.APP_CONFIG = {
    // 基础信息
    QQ_NUMBER: '1973737092',
    WECHAT_ID: 'ssbtt114514',
    BILI_UID: '3546557150399113',
    BILI_SPACE_URL: 'https://space.bilibili.com/',

    // GitHub配置
    GITHUB_API_URL: 'https://api.github.com/users/ssbtt114514/repos?sort=updated&per_page=100',
    GITHUB_HOMEPAGE: 'https://github.com/ssbtt114514',

    // 项目配置
    CONFIG_JSON_URL: './config.json',

    // QQ空间
    QQ_ZONE_URL: 'https://user.qzone.qq.com/',

    // 感谢栏名单：优先 thank/thank.svc，其次 thank/thank.csv
    // （末尾两项是根目录兜底，放哪个都能读到）
    THANK_DATA_URLS: ['./thank/thank.svc', './thank/thank.csv', './thank.svc', './thank.csv']
};
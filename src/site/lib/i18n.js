export const SUPPORTED_LOCALES = ['zh-CN', 'en', 'zh-TW'];
const STORAGE_KEY = 'pd_lang';

export const DICT = {
  'zh-CN': {
    siteName: 'packages-dash',
    siteTagline: 'ZIT Studio',
    nav: {
      overview: '总览',
      dashboard: '控制台',
      admin: '管理',
      docs: 'API 文档',
      login: '登录',
    },
    theme: {
      light: '浅色',
      dark: '深色',
      aria: '切换浅色或深色主题',
    },
    lang: {
      aria: '切换界面语言',
    },
    telemetry: {
      queue: '排队',
      loading: '正在连接软件源状态...',
      unavailable: '状态暂不可用',
    },
    footer: {
      left: 'ZIT Studio · APT 构建调度中心',
      right: 'GPL-3.0-only · dash.zitzhen.cn',
    },
    status: {
      idle: '空闲',
      waiting: '排队中',
      dispatched: '已派发',
      running: '构建中',
      published: '已发布',
      discarded: '已丢弃',
      cancelled: '已取消',
      failed: '失败',
      active: '有效',
      revoked: '已吊销',
      stopped: '已中止',
    },
    overview: {
      pageTitle: '总览',
      title: 'APT 软件源构建总览',
      desc: '实时展示 ZGS、ZSS、KSS 三个软件源的构建批次、排队队列与已收录软件包。',
      synced: '实时 · Cloudflare Edge',
      loadingSources: '正在加载软件源状态...',
      loadSourcesErr: '无法加载实时状态。',
      waiting: '排队中',
      batchState: '批次状态',
      supportedArches: '支持架构',
      viewRun: '查看当前 Run',
      noActiveRun: '无进行中批次',
      aptRepo: 'APT 软件源',
      indexedTitle: '已收录软件包',
      indexedSub: '由各源仓库 Software.list 控制',
      filterAll: 'all',
      searchPlaceholder: '搜索仓库名、ref 或架构...',
      colSource: '软件源',
      colRepo: '仓库',
      colRef: '构建 Ref',
      colArch: '默认架构',
      colStatus: '状态',
      loadingPackages: '正在加载...',
      loadPackagesErr: '加载失败',
      emptyPackages: '暂无匹配的软件包',
      defaultRef: '(default)',
    },
    dashboard: {
      pageTitle: '开发者控制台',
      title: '开发者控制台',
      desc: '管理已认领的软件包仓库、每小时构建配额、API 密钥与活跃构建任务。',
      logout: '退出',
      authNotice: '请先登录以管理项目、API Keys 与构建请求。',
      authBtn: '通过 GitHub 登录',
      projectsTitle: '已认领项目与配额',
      projectsSub: '每小时 5 次滑动窗口（high / emergency 可豁免）',
      claimPlaceholder: 'https://github.com/owner/repo',
      claimBtn: '校验权限并认领',
      claimOk: '认领成功（所在源：{sources}）',
      claimErr: '认领失败：{error}',
      colProject: '项目仓库',
      colQuota: '本小时用量',
      colTrigger: '触发构建',
      triggerBtn: '触发构建',
      archDefault: '默认架构',
      archBoth: 'amd64 + arm64',
      archAmd64: '仅 amd64',
      archArm64: '仅 arm64',
      noProjects: '尚未认领任何项目。',
      enqueuedToast: '已入队构建请求（intent: {intent}）',
      triggerErr: '触发失败（{status}）：{error}',
      keysTitle: 'API 密钥',
      keyNamePlaceholder: '密钥名称，例如 ci-release',
      scopeBuild: 'build（触发与查询）',
      scopeRead: 'read（仅查询）',
      ttlLabel: '有效天数',
      createKeyBtn: '生成密钥',
      createKeyErr: '创建失败：{error}',
      secretNotice: '新 API Key 明文仅展示一次，请立即保存：',
      copyBtn: '复制',
      copiedBtn: '已复制',
      colKeyName: '名称',
      colPrefix: '前缀',
      colScope: '权限',
      colState: '状态',
      colAction: '操作',
      revokeBtn: '吊销',
      revokedToast: '已吊销 API Key',
      noKeys: '暂无 API Key。',
      buildsTitle: '我的构建请求',
      colSource: '软件源',
      colPkg: '软件包',
      colArch: '架构',
      colUrgency: '紧急度',
      colRunAction: 'Run / 操作',
      viewRun: 'Run',
      stopBtn: '停止',
      stopOk: '已处理停止请求：{result}',
      stopErr: '无法停止（{status}）：{error}',
      noBuilds: '暂无构建记录。',
      dismiss: '关闭',
    },
    admin: {
      pageTitle: '管理面板',
      title: '管理员面板',
      desc: '调整全量项目每小时构建上限、监控全局活跃队列与近期审计日志。',
      authRequired: '需要管理员身份登录。',
      quotasTitle: '全量项目配额',
      colProject: '项目',
      colOwner: '所有者',
      colLimit: '每小时上限',
      colAction: '操作',
      saveBtn: '保存',
      saveOk: '已更新配额：{pkg}（{limit}/hr）',
      saveErr: '更新配额失败',
      noProjects: '暂无已认领项目。',
      queueTitle: '活跃队列',
      colSource: '软件源',
      colPkg: '软件包',
      colState: '状态',
      colSubmitter: '提交者',
      noQueue: '当前无活跃请求。',
      auditTitle: '近期审计日志',
      colTime: '时间',
      colActor: '操作者',
      colAuditAction: '动作',
      colTarget: '目标',
      colDetail: '详情',
      noAudit: '暂无审计记录。',
    },
    docs: {
      pageTitle: 'API 文档',
      title: 'packages-dash API 文档',
      desc: '所有构建与查询接口均使用 Bearer Token 认证（Authorization: Bearer pd_live_...）。',
      copyBtn: '复制命令',
      copiedBtn: '已复制',
      ep1Title: '触发软件包构建',
      ep1Desc: 'source 必填（zgs / zss / kss / all），package 不允许带 #ref 片段（构建 ref 由源仓库的 Software.list 控制）。可选 architectures（["amd64"] / ["arm64"] / ["amd64","arm64"]）：省略时按 Software.list 的 arm64=true 默认决定，未开启时须手动指定；同包同时构建双架构仅扣除 1 次配额。',
      ep1_202: '已入队（空闲源会立刻合并派发）。',
      ep1_409: '同包同源仍在构建或排队中。',
      ep1_422: '目标软件源暂不支持所请求的架构（如向未启用 arm64 的源请求 arm64）。',
      ep1_429: '本小时 5 次配额已满，且 debian/changelog 的 urgency 非 emergency / critical / high。',
      ep2Title: '主动停止或丢弃构建',
      ep2Desc: '按当前所处阶段自动执行取消排队或标记丢弃。',
      ep2_waiting: '仍在排队（waiting）：直接取消并退还配额。',
      ep2_running: 'Build job 仍在运行：标记丢弃，发布阶段剔除其 .deb（不进 APT 索引与 Release），保留构建日志。',
      ep2_409: 'Build job 已完成或已进入发布：返回 409 too_late_to_stop。',
      ep3Title: '查询身份与构建状态',
      ep3Desc: '查询当前账户配额，或按 intent / request ID 追踪构建进度。',
    },
    login: {
      pageTitle: '登录',
      title: '使用 GitHub 登录',
      desc: '通过 GitHub OAuth 认证身份后，可认领你具有 admin 或 maintain 权限的软件包，并自助签发 API Key 触发构建。',
      p1: '自动校验你对目标 GitHub 仓库的 admin 或 maintain 权限',
      p2: '自助签发带权限范围（build / read）与有效期的 API Key',
      p3: '支持随时取消排队或丢弃构建中的产物',
      btn: '通过 GitHub 登录',
    },
    notFound: {
      pageTitle: '页面不存在',
      title: '404',
      desc: '请求的页面不存在。',
      back: '返回总览',
    },
  },

  en: {
    siteName: 'packages-dash',
    siteTagline: 'ZIT Studio',
    nav: {
      overview: 'Overview',
      dashboard: 'Dashboard',
      admin: 'Admin',
      docs: 'API Docs',
      login: 'Sign in',
    },
    theme: {
      light: 'Light',
      dark: 'Dark',
      aria: 'Switch light or dark theme',
    },
    lang: {
      aria: 'Switch interface language',
    },
    telemetry: {
      queue: 'QUEUE',
      loading: 'Connecting to APT sources...',
      unavailable: 'Status unavailable',
    },
    footer: {
      left: 'ZIT Studio · APT Build Scheduler',
      right: 'GPL-3.0-only · dash.zitzhen.cn',
    },
    status: {
      idle: 'idle',
      waiting: 'waiting',
      dispatched: 'dispatched',
      running: 'running',
      published: 'published',
      discarded: 'discarded',
      cancelled: 'cancelled',
      failed: 'failed',
      active: 'active',
      revoked: 'revoked',
      stopped: 'stopped',
    },
    overview: {
      pageTitle: 'Overview',
      title: 'APT Repository Build Overview',
      desc: 'Live build batches, dispatch queues, and indexed Debian packages across ZGS, ZSS, and KSS.',
      synced: 'Live · Cloudflare Edge',
      loadingSources: 'Loading source status...',
      loadSourcesErr: 'Unable to load live status.',
      waiting: 'Queued',
      batchState: 'Batch state',
      supportedArches: 'Arches',
      viewRun: 'View active run',
      noActiveRun: 'No active batch',
      aptRepo: 'APT archive',
      indexedTitle: 'Indexed packages',
      indexedSub: 'Controlled by Software.list in each source repo',
      filterAll: 'all',
      searchPlaceholder: 'Filter repository, ref, or arch...',
      colSource: 'Source',
      colRepo: 'Repository',
      colRef: 'Build ref',
      colArch: 'Default arch',
      colStatus: 'Status',
      loadingPackages: 'Loading...',
      loadPackagesErr: 'Failed to load packages.',
      emptyPackages: 'No packages matched.',
      defaultRef: '(default)',
    },
    dashboard: {
      pageTitle: 'Developer Dashboard',
      title: 'Developer Dashboard',
      desc: 'Manage claimed GitHub repositories, hourly build quotas, API keys, and active build requests.',
      logout: 'Sign out',
      authNotice: 'Sign in to manage projects, API keys, and build requests.',
      authBtn: 'Sign in with GitHub',
      projectsTitle: 'Claimed projects & quota',
      projectsSub: '5 builds per hour sliding window (high / emergency exempt)',
      claimPlaceholder: 'https://github.com/owner/repo',
      claimBtn: 'Verify & claim',
      claimOk: 'Claimed successfully (sources: {sources})',
      claimErr: 'Claim failed: {error}',
      colProject: 'Repository',
      colQuota: 'Hourly usage',
      colTrigger: 'Trigger build',
      triggerBtn: 'Build',
      archDefault: 'Default arch',
      archBoth: 'amd64 + arm64',
      archAmd64: 'amd64 only',
      archArm64: 'arm64 only',
      noProjects: 'No claimed projects yet.',
      enqueuedToast: 'Build enqueued (intent: {intent})',
      triggerErr: 'Trigger failed ({status}): {error}',
      keysTitle: 'API Keys',
      keyNamePlaceholder: 'Key name, e.g. ci-release',
      scopeBuild: 'build (trigger & read)',
      scopeRead: 'read (read-only)',
      ttlLabel: 'TTL (days)',
      createKeyBtn: 'Create key',
      createKeyErr: 'Failed to create key: {error}',
      secretNotice: 'Copy this API key now — it will not be shown again:',
      copyBtn: 'Copy',
      copiedBtn: 'Copied',
      colKeyName: 'Name',
      colPrefix: 'Prefix',
      colScope: 'Scope',
      colState: 'Status',
      colAction: 'Action',
      revokeBtn: 'Revoke',
      revokedToast: 'API key revoked',
      noKeys: 'No API keys yet.',
      buildsTitle: 'My build requests',
      colSource: 'Source',
      colPkg: 'Package',
      colArch: 'Arch',
      colUrgency: 'Urgency',
      colRunAction: 'Run / Action',
      viewRun: 'Run',
      stopBtn: 'Stop',
      stopOk: 'Stop processed: {result}',
      stopErr: 'Cannot stop ({status}): {error}',
      noBuilds: 'No build requests yet.',
      dismiss: 'Dismiss',
    },
    admin: {
      pageTitle: 'Admin Console',
      title: 'Admin Console',
      desc: 'Adjust project hourly quotas, inspect global active queues, and review recent audit logs.',
      authRequired: 'Administrator sign-in required.',
      quotasTitle: 'All project quotas',
      colProject: 'Project',
      colOwner: 'Owner',
      colLimit: 'Hourly limit',
      colAction: 'Action',
      saveBtn: 'Save',
      saveOk: 'Quota updated: {pkg} ({limit}/hr)',
      saveErr: 'Failed to update quota',
      noProjects: 'No claimed projects.',
      queueTitle: 'Active queue',
      colSource: 'Source',
      colPkg: 'Package',
      colState: 'Status',
      colSubmitter: 'Submitted by',
      noQueue: 'No active requests.',
      auditTitle: 'Recent audit log',
      colTime: 'Time',
      colActor: 'Actor',
      colAuditAction: 'Action',
      colTarget: 'Target',
      colDetail: 'Detail',
      noAudit: 'No audit entries.',
    },
    docs: {
      pageTitle: 'API Docs',
      title: 'packages-dash API Reference',
      desc: 'Authenticate all build and status endpoints with Authorization: Bearer pd_live_...',
      copyBtn: 'Copy',
      copiedBtn: 'Copied',
      ep1Title: 'Trigger a package build',
      ep1Desc: 'source is required (zgs / zss / kss / all). package must not include a #ref fragment; refs are pinned in Software.list. Optional architectures (["amd64"] / ["arm64"] / ["amd64","arm64"]): omitted defaults to Software.list arm64=true, otherwise specify manually. Building both arches charges 1 quota unit.',
      ep1_202: 'Enqueued. Idle sources dispatch immediately to GitHub Actions.',
      ep1_409: 'A build for the same package and source is already queued or running.',
      ep1_422: 'Requested architecture is not supported by the target source.',
      ep1_429: 'Hourly quota (5) reached and debian/changelog urgency is not emergency / critical / high.',
      ep2Title: 'Stop or discard a build',
      ep2Desc: 'Automatically cancels queued builds or marks running builds for artifact discard.',
      ep2_waiting: 'Still queued (waiting): cancels immediately and refunds quota.',
      ep2_running: 'Build job running: marks for discard so its .deb is excluded from APT index & Release while keeping logs.',
      ep2_409: 'Build job already finished or entered publish stage: returns 409 too_late_to_stop.',
      ep3Title: 'Inspect identity and build status',
      ep3Desc: 'Check your claimed project quotas or track build progress by intent / request ID.',
    },
    login: {
      pageTitle: 'Sign in',
      title: 'Sign in with GitHub',
      desc: 'Authenticate via GitHub OAuth to claim repositories where you have admin or maintain access, and issue API keys to trigger builds.',
      p1: 'Verifies your admin or maintain permission on target repositories',
      p2: 'Self-service scoped API keys (build / read) with configurable TTL',
      p3: 'Cancel queued builds or discard in-flight artifacts before publish',
      btn: 'Continue with GitHub',
    },
    notFound: {
      pageTitle: 'Not Found',
      title: '404',
      desc: 'The requested page does not exist.',
      back: 'Back to overview',
    },
  },

  'zh-TW': {
    siteName: 'packages-dash',
    siteTagline: 'ZIT Studio',
    nav: {
      overview: '總覽',
      dashboard: '控制台',
      admin: '管理',
      docs: 'API 文件',
      login: '登入',
    },
    theme: {
      light: '淺色',
      dark: '深色',
      aria: '切換淺色或深色主題',
    },
    lang: {
      aria: '切換介面語言',
    },
    telemetry: {
      queue: '排隊',
      loading: '正在連線軟體源狀態...',
      unavailable: '狀態暫不可用',
    },
    footer: {
      left: 'ZIT Studio · APT 建置排程中心',
      right: 'GPL-3.0-only · dash.zitzhen.cn',
    },
    status: {
      idle: '空閒',
      waiting: '排隊中',
      dispatched: '已派發',
      running: '建置中',
      published: '已發布',
      discarded: '已丟棄',
      cancelled: '已取消',
      failed: '失敗',
      active: '有效',
      revoked: '已撤銷',
      stopped: '已中止',
    },
    overview: {
      pageTitle: '總覽',
      title: 'APT 軟體源建置總覽',
      desc: '即時顯示 ZGS、ZSS、KSS 三個軟體源的建置批次、排隊佇列與已收錄套件。',
      synced: '即時 · Cloudflare Edge',
      loadingSources: '正在載入軟體源狀態...',
      loadSourcesErr: '無法載入即時狀態。',
      waiting: '排隊中',
      batchState: '批次狀態',
      supportedArches: '支援架構',
      viewRun: '檢視目前 Run',
      noActiveRun: '無進行中批次',
      aptRepo: 'APT 軟體源',
      indexedTitle: '已收錄套件',
      indexedSub: '由各源倉庫 Software.list 控制',
      filterAll: 'all',
      searchPlaceholder: '搜尋倉庫名稱、ref 或架構...',
      colSource: '軟體源',
      colRepo: '倉庫',
      colRef: '建置 Ref',
      colArch: '預設架構',
      colStatus: '狀態',
      loadingPackages: '正在載入...',
      loadPackagesErr: '載入失敗',
      emptyPackages: '找不到符合的套件',
      defaultRef: '(default)',
    },
    dashboard: {
      pageTitle: '開發者控制台',
      title: '開發者控制台',
      desc: '管理已認領的套件倉庫、每小時建置配額、API 金鑰與進行中的建置任務。',
      logout: '登出',
      authNotice: '請先登入以管理專案、API Keys 與建置請求。',
      authBtn: '透過 GitHub 登入',
      projectsTitle: '已認領專案與配額',
      projectsSub: '每小時 5 次滑動視窗（high / emergency 可豁免）',
      claimPlaceholder: 'https://github.com/owner/repo',
      claimBtn: '驗證權限並認領',
      claimOk: '認領成功（所在源：{sources}）',
      claimErr: '認領失敗：{error}',
      colProject: '專案倉庫',
      colQuota: '本小時用量',
      colTrigger: '觸發建置',
      triggerBtn: '觸發建置',
      archDefault: '預設架構',
      archBoth: 'amd64 + arm64',
      archAmd64: '僅 amd64',
      archArm64: '僅 arm64',
      noProjects: '尚未認領任何專案。',
      enqueuedToast: '已加入建置佇列（intent: {intent}）',
      triggerErr: '觸發失敗（{status}）：{error}',
      keysTitle: 'API 金鑰',
      keyNamePlaceholder: '金鑰名稱，例如 ci-release',
      scopeBuild: 'build（觸發與查詢）',
      scopeRead: 'read（僅查詢）',
      ttlLabel: '有效天數',
      createKeyBtn: '產生金鑰',
      createKeyErr: '建立失敗：{error}',
      secretNotice: '新 API Key 明文僅顯示一次，請立即妥善保存：',
      copyBtn: '複製',
      copiedBtn: '已複製',
      colKeyName: '名稱',
      colPrefix: '前綴',
      colScope: '權限',
      colState: '狀態',
      colAction: '操作',
      revokeBtn: '撤銷',
      revokedToast: '已撤銷 API Key',
      noKeys: '尚無 API Key。',
      buildsTitle: '我的建置請求',
      colSource: '軟體源',
      colPkg: '套件',
      colArch: '架構',
      colUrgency: '緊急度',
      colRunAction: 'Run / 操作',
      viewRun: 'Run',
      stopBtn: '停止',
      stopOk: '已處理停止請求：{result}',
      stopErr: '無法停止（{status}）：{error}',
      noBuilds: '尚無建置紀錄。',
      dismiss: '關閉',
    },
    admin: {
      pageTitle: '管理面板',
      title: '管理員面板',
      desc: '調整全量專案每小時建置上限、監控全域活躍佇列與近期稽核日誌。',
      authRequired: '需要管理員身分登入。',
      quotasTitle: '全量專案配額',
      colProject: '專案',
      colOwner: '擁有者',
      colLimit: '每小時上限',
      colAction: '操作',
      saveBtn: '儲存',
      saveOk: '已更新配額：{pkg}（{limit}/hr）',
      saveErr: '更新配額失敗',
      noProjects: '尚無已認領專案。',
      queueTitle: '活躍佇列',
      colSource: '軟體源',
      colPkg: '套件',
      colState: '狀態',
      colSubmitter: '提交者',
      noQueue: '目前無活躍請求。',
      auditTitle: '近期稽核日誌',
      colTime: '時間',
      colActor: '操作者',
      colAuditAction: '動作',
      colTarget: '目標',
      colDetail: '詳情',
      noAudit: '尚無稽核紀錄。',
    },
    docs: {
      pageTitle: 'API 文件',
      title: 'packages-dash API 文件',
      desc: '所有建置與查詢介面皆使用 Bearer Token 驗證（Authorization: Bearer pd_live_...）。',
      copyBtn: '複製指令',
      copiedBtn: '已複製',
      ep1Title: '觸發套件建置',
      ep1Desc: 'source 必填（zgs / zss / kss / all），package 不可包含 #ref 片段（建置 ref 由源倉庫的 Software.list 控制）。可選 architectures（["amd64"] / ["arm64"] / ["amd64","arm64"]）：省略時依 Software.list 的 arm64=true 預設決定，未開啟時須手動指定；同套件同時建置雙架構僅扣除 1 次配額。',
      ep1_202: '已加入佇列（空閒源會立刻合併派發）。',
      ep1_409: '同套件同來源仍在建置或排隊中。',
      ep1_422: '目標軟體源暫不支援所請求的架構（如向未啟用 arm64 的源請求 arm64）。',
      ep1_429: '本小時 5 次配額已滿，且 debian/changelog 的 urgency 非 emergency / critical / high。',
      ep2Title: '主動停止或丟棄建置',
      ep2Desc: '依目前所處階段自動執行取消排隊或標記丟棄。',
      ep2_waiting: '仍在排隊（waiting）：直接取消並退還配額。',
      ep2_running: 'Build job 仍在執行：標記丟棄，發布階段剔除其 .deb（不進 APT 索引與 Release），保留建置日誌。',
      ep2_409: 'Build job 已完成或已進入發布：回傳 409 too_late_to_stop。',
      ep3Title: '查詢身分與建置狀態',
      ep3Desc: '查詢目前帳戶配額，或依 intent / request ID 追蹤建置進度。',
    },
    login: {
      pageTitle: '登入',
      title: '使用 GitHub 登入',
      desc: '透過 GitHub OAuth 驗證身分後，可認領你具有 admin 或 maintain 權限的套件，並自助簽發 API Key 觸發建置。',
      p1: '自動驗證你對目標 GitHub 倉庫的 admin 或 maintain 權限',
      p2: '自助簽發帶權限範圍（build / read）與有效期的 API Key',
      p3: '支援隨時取消排隊或丟棄建置中的產物',
      btn: '透過 GitHub 登入',
    },
    notFound: {
      pageTitle: '頁面不存在',
      title: '404',
      desc: '請求的頁面不存在。',
      back: '返回總覽',
    },
  },
};

function lookup(obj, path) {
  return path.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

export function normalizeLocale(input) {
  if (!input) return null;
  const raw = String(input).trim().toLowerCase();
  if (raw === 'zh-tw' || raw === 'zh-hk' || raw === 'zh-mo' || raw.includes('hant')) return 'zh-TW';
  if (raw === 'zh-cn' || raw === 'zh-sg' || raw === 'zh' || raw.includes('hans')) return 'zh-CN';
  if (raw.startsWith('en')) return 'en';
  return null;
}

export function getLocale() {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const saved = normalizeLocale(localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }
  const navLang = normalizeLocale(navigator.language || (navigator.languages && navigator.languages[0]));
  return navLang || 'zh-CN';
}

export function t(key, params = {}, locale = getLocale()) {
  const table = DICT[locale] || DICT['zh-CN'];
  let val = lookup(table, key);
  if (val === undefined) val = lookup(DICT['zh-CN'], key);
  if (val === undefined) return key;
  return String(val).replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? String(params[k]) : `{${k}}`));
}

export function translateStatus(state, locale = getLocale()) {
  const key = String(state || '').toLowerCase();
  const table = DICT[locale] || DICT['zh-CN'];
  return (table.status && table.status[key]) || state || '-';
}

export function applyI18n(root = document, locale = getLocale()) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;

  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key, {}, locale);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key, {}, locale));
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key, {}, locale));
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key, {}, locale));
  });

  const titleKey = document.body?.dataset?.titleKey;
  if (titleKey) {
    document.title = `${t(titleKey, {}, locale)} · ${t('siteName', {}, locale)}`;
  }

  document.querySelectorAll('[data-lang-opt]').forEach((btn) => {
    const active = btn.getAttribute('data-lang-opt') === locale;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

export function setLocale(nextLocale) {
  const normalized = normalizeLocale(nextLocale) || 'zh-CN';
  try {
    localStorage.setItem(STORAGE_KEY, normalized);
  } catch {
    // ignore storage errors
  }
  applyI18n(document, normalized);
  window.dispatchEvent(new CustomEvent('pd:langchange', { detail: { locale: normalized } }));
  return normalized;
}

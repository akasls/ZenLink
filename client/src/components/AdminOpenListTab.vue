<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import {
  openlistApi,
  type DriveDriverType,
  type DriveMountItem,
  type OpenListAuthMode,
  type WebDavAccountItem,
} from '@/api';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  HardDrive,
  Cloud,
  Folder,
  Globe,
  Plus,
  Pencil,
  Trash2,
  PlugZap,
  Loader2,
  Copy,
  ShieldCheck,
  KeyRound,
  ExternalLink,
  Server,
  HelpCircle,
  Users,
  BookOpen,
} from 'lucide-vue-next';

const emit = defineEmits<{
  changed: [];
}>();

const siteStore = useSiteStore();

const DRIVER_OPTIONS: Array<{ value: DriveDriverType; label: string; desc: string }> = [
  { value: 'google_drive', label: 'Google Drive', desc: '谷歌网盘 REST API v3 直连挂载' },
  { value: 'onedrive', label: 'Microsoft OneDrive', desc: '微软网盘 / SharePoint Graph API 直连' },
  { value: 'dropbox', label: 'Dropbox', desc: 'Dropbox API v2 国际网盘直连' },
  { value: 'aliyundrive', label: '阿里云盘', desc: '阿里云盘 OpenAPI（支持资源盘/备份盘）' },
  { value: 'baidu_netdisk', label: '百度网盘', desc: '百度网盘开放平台 xpan API 直连' },
  { value: 'pan123', label: '123云盘', desc: '123云盘开放平台 Client ID / Secret 直连' },
  { value: 'quark', label: '夸克网盘', desc: '夸克网盘网页 Cookie 挂载浏览与下载' },
  { value: 'webdav', label: 'WebDAV 网盘', desc: '兼容坚果云、Nextcloud、群晖 NAS、InfiniCloud、123云盘' },
  { value: 's3', label: 'S3 / R2 / OSS 对象存储', desc: '兼容 Cloudflare R2、AWS S3、阿里云 OSS、MinIO' },
  { value: 'local', label: '本机存储目录', desc: '挂载服务器本地安全隔离目录' },
  { value: 'openlist', label: 'OpenList / AList 实例', desc: '可选挂载外部 OpenList / AList v3 服务' },
];

const WEBDAV_PRESETS: Array<{ label: string; name: string; mountPath: string; url: string }> = [
  { label: '坚果云', name: '坚果云 WebDAV', mountPath: '/Jianguoyun', url: 'https://dav.jianguoyun.com/dav/' },
  { label: 'Nextcloud', name: 'Nextcloud', mountPath: '/Nextcloud', url: 'https://cloud.example.com/remote.php/dav/files/username/' },
  { label: '群晖 NAS', name: '群晖 NAS', mountPath: '/Synology', url: 'https://nas.example.com:5006/' },
  { label: 'InfiniCloud', name: 'InfiniCloud', mountPath: '/InfiniCloud', url: 'https://your-server.teracloud.jp/dav/' },
  { label: '123云盘 WebDAV', name: '123云盘 WebDAV', mountPath: '/123WebDAV', url: 'https://webdav.123pan.cn/webdav/' },
];

const DRIVER_TUTORIALS: Record<
  DriveDriverType,
  { title: string; link?: { label: string; url: string }; steps: string[]; tip?: string }
> = {
  google_drive: {
    title: 'Google Drive 挂载教程',
    link: { label: '打开 Google Cloud 控制台', url: 'https://console.cloud.google.com/apis/credentials' },
    steps: [
      '进入 Google Cloud 控制台新建项目，在「API 和服务 → 库」中启用 Google Drive API。',
      '在「OAuth 同意屏幕」中添加自己的 Google 邮箱为测试用户，然后创建「OAuth 客户端 ID」（应用类型选桌面应用或 Web 应用，重定向 URI 填 http://localhost）。',
      '将获取到的 Client ID 和 Client Secret 填入下方，点击「OAuth2 授权码一键换取」中的「打开官方授权页」，登录授权后从跳转地址栏复制 code=... 粘贴并点击「换取」，即可自动填入长期有效的 Refresh Token。',
      '根文件夹 ID 默认填 root（代表整个云端硬盘），也可填写指定文件夹网址末尾的 ID。',
    ],
  },
  onedrive: {
    title: 'Microsoft OneDrive 挂载教程',
    link: { label: '打开 Azure 应用注册', url: 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade' },
    steps: [
      '登录 Azure 门户 →「应用注册 → 新注册」，账户类型选「任何组织目录中的账户和个人 Microsoft 账户」，重定向 URI 选 Web 并填 http://localhost。',
      '复制「应用程序(客户端) ID」填入 Client ID；在「证书和密码」中新建客户端密码并复制其「值」填入 Client Secret。',
      '在「API 权限」中添加 Microsoft Graph → 委托权限：Files.ReadWrite.All 与 offline_access。',
      '使用下方「OAuth2 授权码一键换取」打开授权页，复制回调地址中的 code=... 点击「换取」自动获取 Refresh Token（世纪互联账户请将区域切换为 21Vianet）。',
    ],
  },
  dropbox: {
    title: 'Dropbox 挂载教程',
    link: { label: '打开 Dropbox 开发者控制台', url: 'https://www.dropbox.com/developers/apps' },
    steps: [
      '在 Dropbox App Console 点击 Create app，选择 Scoped access → Full Dropbox（或 App folder）。',
      '在 Permissions 标签页勾选 files.metadata.read、files.content.read、files.content.write 并保存。',
      '在 Settings 标签页添加 Redirect URI：http://localhost，复制 App key 与 App secret 填入下方。',
      '点击下方 OAuth2 授权页获取回调 code 并一键换取长期 Refresh Token（也可直接填入短期 Access Token 临时测试）。',
    ],
  },
  aliyundrive: {
    title: '阿里云盘 OpenAPI 挂载教程',
    link: { label: '打开阿里云盘开放平台', url: 'https://www.alipan.com/developer' },
    steps: [
      '前往阿里云盘开放平台申请应用，获得 Client ID 与 Client Secret，或通过官方 OAuth 授权获取 Refresh Token。',
      '如果已有长期有效或现成的 Access Token，也可跳过 Client ID 直接填写 Access Token。',
      '「云盘空间」按需选择资源盘 (resource) 或备份盘 (backup)；根文件夹 ID 留空或填 root 表示根目录。',
    ],
  },
  baidu_netdisk: {
    title: '百度网盘 OpenAPI 挂载教程',
    link: { label: '打开百度网盘开放平台', url: 'https://pan.baidu.com/union/console/applist' },
    steps: [
      '登录百度网盘开放平台创建应用，记录 AppKey（Client ID）与 SecretKey（Client Secret）。',
      '通过百度 OAuth 授权流程获取 Refresh Token（或直接填入短期 Access Token）。',
      '根目录默认填 / 即可访问全盘，也可填 /apps/应用目录 仅挂载指定子目录。',
    ],
  },
  pan123: {
    title: '123云盘开放平台挂载教程',
    link: { label: '打开 123云盘开放平台', url: 'https://www.123pan.com/developer' },
    steps: [
      '登录 123云盘开放平台创建应用，直接获取 Client ID 与 Client Secret。',
      '将 Client ID 和 Client Secret 填入下方即可，系统会自动换取与续期开放平台 Access Token。',
      '根文件夹 ID 填 0 表示整个网盘根目录；如果只挂载单个目录，可填写对应目录的数字 fileId。',
    ],
    tip: '若未申请开放平台权限，也可以改用「WebDAV 网盘」驱动并点击「123云盘 WebDAV」预设挂载。',
  },
  quark: {
    title: '夸克网盘挂载教程',
    link: { label: '打开夸克网盘网页版', url: 'https://pan.quark.cn/' },
    steps: [
      '使用电脑浏览器登录 pan.quark.cn，按 F12 打开开发者工具并切换到 Network（网络）面板。',
      '刷新页面，点击任意发往 drive-pc.quark.cn 的请求，在 Request Headers 中复制完整的 Cookie 字符串粘贴到下方。',
      '根文件夹 FID 填 0 表示根目录，也可以填入指定文件夹网址中的 FID。',
    ],
    tip: '夸克 Cookie 过期后重新粘贴更新即可；支持目录浏览、流式预览下载、新建文件夹、重命名与删除。',
  },
  webdav: {
    title: 'WebDAV 网盘挂载教程',
    steps: [
      '可先点击上方「坚果云 / Nextcloud / 群晖 NAS / InfiniCloud / 123云盘 WebDAV」预设一键填入标准地址。',
      '坚果云用户：登录网页版 → 账户信息 → 安全选项 → 第三方应用管理 → 添加应用并生成「应用密码」（不要填登录密码！）。',
      'Nextcloud / 群晖 NAS：在服务端开启 WebDAV 并填写公网 HTTPS 地址（出于 SSRF 安全规范，禁止填写内网/环回地址）。',
      '若服务端使用 Bearer Token 认证，可将认证方式切换为「Bearer Token」。',
    ],
  },
  s3: {
    title: 'S3 / R2 / OSS 对象存储挂载教程',
    steps: [
      'Cloudflare R2：在 R2 控制台创建 API Token（含对象读写权限），Endpoint 填 https://<AccountID>.r2.cloudflarestorage.com，Region 填 auto。',
      '阿里云 OSS / 腾讯云 COS / AWS S3：填写对应区域公网 Endpoint、Bucket 名称与 Access Key / Secret Key。',
      '自建 MinIO 等路径风格对象存储请开启「启用 Path-Style」。',
      '如已绑定自定义 CDN 公开域名，填入「自定义公网 CDN 域名」后将直接返回高速直链。',
    ],
  },
  local: {
    title: '本机存储目录挂载教程',
    steps: [
      '为确保服务器文件安全，所有本机目录均严格隔离在 server/data/drive/ 沙箱内。',
      '「子目录名称」可填例如 media 或 public-files（留空自动按挂载 ID 建目录），保存后自动创建。',
      '支持网页直接拖拽上传、在线播放图片/音乐/视频、并通过独立 WebDAV 账号挂载到本地电脑或播放器。',
    ],
  },
  openlist: {
    title: 'OpenList / AList 实例挂载教程',
    steps: [
      '如果你已有运行中的 OpenList / AList v3 实例，填写其公网地址（如 https://pan.yourdomain.com）。',
      '认证方式推荐使用 OpenList 后台「设置 → 其他 → 令牌」中的 API Token，也支持账号密码或访客免密模式。',
      '根目录填 / 或具体子路径（如 /共享资源）即可将其聚合进 ZenLink 网盘。',
    ],
  },
};

const mounts = ref<DriveMountItem[]>([]);
const publicEnabled = ref(false);
const loading = ref(false);
const savingGlobal = ref(false);
const testingId = ref<string | null>(null);

// 新增 / 编辑挂载弹窗
const showDialog = ref(false);
const showTutorial = ref(false);
const editingId = ref<string | null>(null);
const savingMount = ref(false);

// 独立 WebDAV 账号管理状态
const webdavAccounts = ref<WebDavAccountItem[]>([]);
const loadingWebdav = ref(false);
const showWebdavDialog = ref(false);
const editingWebdavId = ref<string | null>(null);
const savingWebdav = ref(false);
const webdavForm = reactive<{
  username: string;
  password: string;
  remark: string;
  root_path: string;
  allowed_mount_ids: string[];
  can_read: boolean;
  can_write: boolean;
  can_delete: boolean;
  enabled: boolean;
}>({
  username: '',
  password: '',
  remark: '',
  root_path: '/',
  allowed_mount_ids: [],
  can_read: true,
  can_write: false,
  can_delete: false,
  enabled: true,
});

const currentTutorial = computed(() => DRIVER_TUTORIALS[form.driver]);
const webdavEndpointUrl = computed(() => {
  if (typeof window === 'undefined') return '/dav/';
  return `${window.location.origin}/dav/`;
});

const form = reactive<{
  name: string;
  mount_path: string;
  remark: string;
  driver: DriveDriverType;
  enabled: boolean;
  public_visible: boolean;
  public_download: boolean;
  public_upload: boolean;
  // Google Drive / OneDrive / Dropbox / 国内网盘
  client_id: string;
  client_secret: string;
  refresh_token: string;
  access_token: string;
  cookie: string;
  drive_type: 'resource' | 'backup';
  root_folder_id: string;
  tenant: string;
  region: 'global' | 'cn';
  root_path: string;
  // S3
  endpoint: string;
  s3_region: string;
  bucket: string;
  access_key_id: string;
  secret_access_key: string;
  prefix: string;
  public_domain: string;
  force_path_style: boolean;
  // WebDAV
  url: string;
  webdav_auth_type: 'basic' | 'bearer';
  username: string;
  password: string;
  // Local
  root_subpath: string;
  // OpenList
  base_url: string;
  auth_mode: OpenListAuthMode;
  token: string;
}>({
  name: '',
  mount_path: '',
  remark: '',
  driver: 'google_drive',
  enabled: true,
  public_visible: false,
  public_download: true,
  public_upload: false,
  client_id: '',
  client_secret: '',
  refresh_token: '',
  access_token: '',
  cookie: '',
  drive_type: 'resource',
  root_folder_id: 'root',
  tenant: 'common',
  region: 'global',
  root_path: '/',
  endpoint: '',
  s3_region: 'auto',
  bucket: '',
  access_key_id: '',
  secret_access_key: '',
  prefix: '',
  public_domain: '',
  force_path_style: false,
  url: '',
  webdav_auth_type: 'basic',
  username: '',
  password: '',
  root_subpath: '',
  base_url: '',
  auth_mode: 'token',
  token: '',
});

// OAuth2 授权码换取助手
const oauthRedirectUri = ref('http://localhost');
const oauthCode = ref('');
const exchangingOAuth = ref(false);

const drivePublicUrl = computed(() => {
  if (typeof window === 'undefined') return '/drive';
  return `${window.location.origin}/drive`;
});

const oauthAuthorizeUrl = computed(() => {
  const cid = form.client_id.trim();
  const redirect = oauthRedirectUri.value.trim() || 'http://localhost';
  if (!cid) return '';
  if (form.driver === 'google_drive') {
    const p = new URLSearchParams({
      client_id: cid,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive',
      access_type: 'offline',
      prompt: 'consent',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
  }
  if (form.driver === 'onedrive') {
    const tenant = encodeURIComponent(form.tenant.trim() || 'common');
    const host = form.region === 'cn' ? 'https://login.chinacloudapi.cn' : 'https://login.microsoftonline.com';
    const p = new URLSearchParams({
      client_id: cid,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'Files.ReadWrite.All offline_access',
    });
    return `${host}/${tenant}/oauth2/v2.0/authorize?${p.toString()}`;
  }
  if (form.driver === 'dropbox') {
    const p = new URLSearchParams({
      client_id: cid,
      redirect_uri: redirect,
      response_type: 'code',
      token_access_type: 'offline',
    });
    return `https://www.dropbox.com/oauth2/authorize?${p.toString()}`;
  }
  return '';
});

async function loadMounts() {
  loading.value = true;
  try {
    const { data } = await openlistApi.getMounts();
    mounts.value = data.mounts || [];
    publicEnabled.value = Boolean(data.public_enabled);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载网盘挂载列表失败');
  } finally {
    loading.value = false;
  }
}

async function toggleGlobalPublic(val: boolean) {
  savingGlobal.value = true;
  try {
    await openlistApi.saveSettings({ public_enabled: val });
    publicEnabled.value = val;
    await siteStore.fetchSettings();
    toast.success(val ? '已开启网盘访客只读访问' : '已关闭网盘访客访问');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新失败');
  } finally {
    savingGlobal.value = false;
  }
}

const DEFAULT_MOUNT_PATHS: Record<DriveDriverType, string> = {
  google_drive: '/GoogleDrive',
  onedrive: '/OneDrive',
  dropbox: '/Dropbox',
  aliyundrive: '/AliyunDrive',
  baidu_netdisk: '/BaiduPan',
  pan123: '/Pan123',
  quark: '/Quark',
  s3: '/S3',
  webdav: '/WebDAV',
  local: '/Local',
  openlist: '/OpenList',
};

function applyWebDavPreset(preset: { name: string; mountPath: string; url: string }) {
  if (!form.name.trim()) form.name = preset.name;
  if (!editingId.value) form.mount_path = preset.mountPath;
  form.url = preset.url;
  form.webdav_auth_type = 'basic';
}

function resetForm(driver: DriveDriverType = 'google_drive') {
  editingId.value = null;
  showTutorial.value = false;
  form.name = '';
  form.mount_path = DEFAULT_MOUNT_PATHS[driver] || '/Drive';
  form.remark = '';
  form.driver = driver;
  form.enabled = true;
  form.public_visible = false;
  form.public_download = true;
  form.public_upload = false;
  form.client_id = '';
  form.client_secret = '';
  form.refresh_token = '';
  form.access_token = '';
  form.cookie = '';
  form.drive_type = 'resource';
  form.root_folder_id = driver === 'pan123' || driver === 'quark' ? '0' : 'root';
  form.tenant = 'common';
  form.region = 'global';
  form.root_path = '/';
  form.endpoint = '';
  form.s3_region = 'auto';
  form.bucket = '';
  form.access_key_id = '';
  form.secret_access_key = '';
  form.prefix = '';
  form.public_domain = '';
  form.force_path_style = false;
  form.url = '';
  form.webdav_auth_type = 'basic';
  form.username = '';
  form.password = '';
  form.root_subpath = '';
  form.base_url = '';
  form.auth_mode = 'token';
  form.token = '';
  oauthCode.value = '';
}

function openCreate(driver: DriveDriverType = 'google_drive') {
  resetForm(driver);
  showDialog.value = true;
}

function openEdit(m: DriveMountItem) {
  resetForm(m.driver);
  editingId.value = m.id;
  form.name = m.name;
  form.mount_path = m.mount_path;
  form.remark = m.remark || '';
  form.driver = m.driver;
  form.enabled = m.enabled;
  form.public_visible = m.public_visible;
  form.public_download = m.public_download !== false;
  form.public_upload = Boolean(m.public_upload);
  const c = m.config || {};
  form.client_id = c.client_id || '';
  form.client_secret = c.client_secret || '';
  form.refresh_token = c.refresh_token || '';
  form.access_token = c.access_token || '';
  form.cookie = c.cookie || '';
  form.drive_type = c.drive_type === 'backup' ? 'backup' : 'resource';
  form.root_folder_id = c.root_folder_id || (m.driver === 'pan123' || m.driver === 'quark' ? '0' : 'root');
  form.tenant = c.tenant || 'common';
  form.region = c.region === 'cn' ? 'cn' : 'global';
  form.root_path = c.root_path || '/';
  form.endpoint = c.endpoint || '';
  form.s3_region = c.region || 'auto';
  form.bucket = c.bucket || '';
  form.access_key_id = c.access_key_id || '';
  form.secret_access_key = c.secret_access_key || '';
  form.prefix = c.prefix || '';
  form.public_domain = c.public_domain || '';
  form.force_path_style = Boolean(c.force_path_style);
  form.url = c.url || '';
  form.webdav_auth_type = c.auth_type === 'bearer' ? 'bearer' : 'basic';
  form.username = c.username || '';
  form.password = c.password || '';
  form.root_subpath = c.root_subpath || '';
  form.base_url = c.base_url || '';
  form.auth_mode = c.auth_mode || 'token';
  form.token = c.token || '';
  showDialog.value = true;
}

function buildConfigPayload(): Record<string, any> {
  if (form.driver === 'google_drive') {
    return {
      client_id: form.client_id.trim(),
      client_secret: form.client_secret.trim(),
      refresh_token: form.refresh_token.trim(),
      root_folder_id: form.root_folder_id.trim() || 'root',
    };
  }
  if (form.driver === 'onedrive') {
    return {
      client_id: form.client_id.trim(),
      client_secret: form.client_secret.trim(),
      refresh_token: form.refresh_token.trim(),
      tenant: form.tenant.trim() || 'common',
      region: form.region,
      root_path: form.root_path.trim() || '/',
    };
  }
  if (form.driver === 'dropbox') {
    return {
      client_id: form.client_id.trim(),
      client_secret: form.client_secret.trim(),
      refresh_token: form.refresh_token.trim(),
      access_token: form.access_token.trim(),
      root_path: form.root_path.trim() || '/',
    };
  }
  if (form.driver === 'aliyundrive') {
    return {
      client_id: form.client_id.trim(),
      client_secret: form.client_secret.trim(),
      refresh_token: form.refresh_token.trim(),
      access_token: form.access_token.trim(),
      drive_type: form.drive_type,
      root_folder_id: form.root_folder_id.trim() || 'root',
    };
  }
  if (form.driver === 'baidu_netdisk') {
    return {
      client_id: form.client_id.trim(),
      client_secret: form.client_secret.trim(),
      refresh_token: form.refresh_token.trim(),
      access_token: form.access_token.trim(),
      root_path: form.root_path.trim() || '/',
    };
  }
  if (form.driver === 'pan123') {
    return {
      client_id: form.client_id.trim(),
      client_secret: form.client_secret.trim(),
      root_folder_id: form.root_folder_id.trim() || '0',
    };
  }
  if (form.driver === 'quark') {
    return {
      cookie: form.cookie.trim(),
      root_folder_id: form.root_folder_id.trim() || '0',
    };
  }
  if (form.driver === 's3') {
    return {
      endpoint: form.endpoint.trim(),
      region: form.s3_region.trim() || 'auto',
      bucket: form.bucket.trim(),
      access_key_id: form.access_key_id.trim(),
      secret_access_key: form.secret_access_key.trim(),
      prefix: form.prefix.trim(),
      public_domain: form.public_domain.trim(),
      force_path_style: form.force_path_style,
    };
  }
  if (form.driver === 'webdav') {
    return {
      url: form.url.trim(),
      auth_type: form.webdav_auth_type,
      username: form.username.trim(),
      password: form.password,
      token: form.token.trim(),
      root_path: form.root_path.trim() || '/',
    };
  }
  if (form.driver === 'local') {
    return {
      root_subpath: form.root_subpath.trim(),
    };
  }
  return {
    base_url: form.base_url.trim(),
    auth_mode: form.auth_mode,
    username: form.username.trim(),
    password: form.password,
    token: form.token.trim(),
    root_path: form.root_path.trim() || '/',
  };
}

async function handleExchangeOAuth() {
  if (form.driver !== 'google_drive' && form.driver !== 'onedrive' && form.driver !== 'dropbox') return;
  if (!form.client_id.trim() || !oauthCode.value.trim()) {
    toast.warning('请填写 Client ID 并粘贴授权回调中的 code');
    return;
  }
  exchangingOAuth.value = true;
  try {
    const { data } = await openlistApi.exchangeOAuthCode({
      provider: form.driver,
      client_id: form.client_id.trim(),
      client_secret: form.client_secret.trim() || undefined,
      redirect_uri: oauthRedirectUri.value.trim() || 'http://localhost',
      code: oauthCode.value.trim(),
      tenant: form.tenant.trim() || 'common',
      region: form.region,
    });
    form.refresh_token = data.refresh_token;
    oauthCode.value = '';
    toast.success('已成功换取并自动填入 Refresh Token');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '换取 Refresh Token 失败');
  } finally {
    exchangingOAuth.value = false;
  }
}

async function handleSaveMount() {
  if (!form.name.trim()) {
    toast.warning('请输入存储显示名称');
    return;
  }
  const mp = form.mount_path.trim();
  if (!mp) {
    toast.warning('请输入挂载路径（例如 /GoogleDrive）');
    return;
  }
  savingMount.value = true;
  try {
    const payload = {
      name: form.name.trim(),
      mount_path: mp.startsWith('/') ? mp : `/${mp}`,
      remark: form.remark.trim(),
      driver: form.driver,
      enabled: form.enabled,
      public_visible: form.public_visible,
      public_download: form.public_download,
      public_upload: form.public_upload,
      config: buildConfigPayload(),
    };
    if (editingId.value) {
      await openlistApi.updateMount(editingId.value, payload);
      toast.success('网盘挂载已更新');
    } else {
      await openlistApi.createMount(payload);
      toast.success('网盘挂载已添加');
    }
    showDialog.value = false;
    await loadMounts();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存挂载失败');
  } finally {
    savingMount.value = false;
  }
}

async function toggleMountEnabled(m: DriveMountItem, val: boolean) {
  try {
    await openlistApi.updateMount(m.id, { enabled: val });
    m.enabled = val;
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '切换状态失败');
  }
}

async function handleTestMount(m: DriveMountItem) {
  testingId.value = m.id;
  try {
    const { data } = await openlistApi.testMount(m.id);
    toast.success(`${m.name} 连接成功（共 ${data.total ?? 0} 项）`);
  } catch (err: any) {
    toast.error(`${m.name} 测试失败：${err?.response?.data?.error || '连接错误'}`);
  } finally {
    testingId.value = null;
  }
}

async function handleDeleteMount(m: DriveMountItem) {
  const ok = await confirmDialog({
    title: '移除网盘挂载',
    message: `确定移除「${m.name} (${m.mount_path})」挂载配置吗？远端网盘文件不会被删除。`,
    confirmText: '确认移除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await openlistApi.deleteMount(m.id);
    toast.success('已移除挂载');
    await loadMounts();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '移除失败');
  }
}

async function copyText(val: string, label: string) {
  try {
    await navigator.clipboard.writeText(val);
    toast.success(`已复制${label}`);
  } catch {
    toast.error('复制失败');
  }
}

async function copyDriveUrl() {
  await copyText(drivePublicUrl.value, '网盘访问地址');
}

// ==================== 独立 WebDAV 账号管理 ====================

async function loadWebDavAccounts() {
  loadingWebdav.value = true;
  try {
    const { data } = await openlistApi.getWebDavAccounts();
    webdavAccounts.value = data.accounts || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载 WebDAV 账号列表失败');
  } finally {
    loadingWebdav.value = false;
  }
}

function openCreateWebDav() {
  editingWebdavId.value = null;
  webdavForm.username = '';
  webdavForm.password = '';
  webdavForm.remark = '';
  webdavForm.root_path = '/';
  webdavForm.allowed_mount_ids = [];
  webdavForm.can_read = true;
  webdavForm.can_write = false;
  webdavForm.can_delete = false;
  webdavForm.enabled = true;
  showWebdavDialog.value = true;
}

function openEditWebDav(acc: WebDavAccountItem) {
  editingWebdavId.value = acc.id;
  webdavForm.username = acc.username;
  webdavForm.password = '';
  webdavForm.remark = acc.remark || '';
  webdavForm.root_path = acc.root_path || '/';
  webdavForm.allowed_mount_ids = [...(acc.allowed_mount_ids || [])];
  webdavForm.can_read = acc.can_read;
  webdavForm.can_write = acc.can_write;
  webdavForm.can_delete = acc.can_delete;
  webdavForm.enabled = acc.enabled;
  showWebdavDialog.value = true;
}

function toggleAllowedMountId(id: string) {
  const idx = webdavForm.allowed_mount_ids.indexOf(id);
  if (idx >= 0) webdavForm.allowed_mount_ids.splice(idx, 1);
  else webdavForm.allowed_mount_ids.push(id);
}

function getMountNamesByIds(ids: string[]): string {
  if (!ids || ids.length === 0) return '全部已启用网盘';
  const names = ids
    .map((id) => mounts.value.find((m) => m.id === id)?.name)
    .filter(Boolean);
  return names.length ? names.join('、') : `${ids.length} 个网盘`;
}

async function handleSaveWebDavAccount() {
  if (!webdavForm.username.trim()) {
    toast.warning('请输入 WebDAV 用户名');
    return;
  }
  if (!editingWebdavId.value && webdavForm.password.length < 6) {
    toast.warning('新建账号密码至少 6 位');
    return;
  }
  if (editingWebdavId.value && webdavForm.password && webdavForm.password.length < 6) {
    toast.warning('新密码至少 6 位（不修改请留空）');
    return;
  }
  savingWebdav.value = true;
  try {
    const basePayload = {
      username: webdavForm.username.trim(),
      remark: webdavForm.remark.trim(),
      root_path: webdavForm.root_path.trim() || '/',
      allowed_mount_ids: [...webdavForm.allowed_mount_ids],
      can_read: webdavForm.can_read,
      can_write: webdavForm.can_write,
      can_delete: webdavForm.can_delete,
      enabled: webdavForm.enabled,
    };
    if (editingWebdavId.value) {
      await openlistApi.updateWebDavAccount(editingWebdavId.value, {
        ...basePayload,
        ...(webdavForm.password ? { password: webdavForm.password } : {}),
      });
      toast.success('WebDAV 账号已更新');
    } else {
      await openlistApi.createWebDavAccount({
        ...basePayload,
        password: webdavForm.password,
      });
      toast.success('WebDAV 账号已创建');
    }
    showWebdavDialog.value = false;
    await loadWebDavAccounts();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存 WebDAV 账号失败');
  } finally {
    savingWebdav.value = false;
  }
}

async function toggleWebDavEnabled(acc: WebDavAccountItem, val: boolean) {
  try {
    await openlistApi.updateWebDavAccount(acc.id, { enabled: val });
    acc.enabled = val;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '切换状态失败');
  }
}

async function handleDeleteWebDavAccount(acc: WebDavAccountItem) {
  const ok = await confirmDialog({
    title: '删除 WebDAV 账号',
    message: `确定删除 WebDAV 账号「${acc.username}」吗？使用该账号连接的客户端将立即失去访问权限。`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await openlistApi.deleteWebDavAccount(acc.id);
    toast.success('已删除 WebDAV 账号');
    await loadWebDavAccounts();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

onMounted(() => {
  loadMounts();
  loadWebDavAccounts();
});
</script>

<template>
  <div class="space-y-6">
    <!-- 1. 多网盘直连挂载列表 -->
    <div class="space-y-3.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div class="flex items-center gap-2">
            <HardDrive class="h-4 w-4 text-primary shrink-0" />
            <h3 class="text-xs font-semibold text-foreground m-0">网盘挂载列表</h3>
            <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-mono">{{ mounts.length }}</Badge>
          </div>
          <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
            支持主流云盘、WebDAV、S3/R2/OSS、本机目录与 OpenList，凭据 AES-256-GCM 加密存储。
          </p>
        </div>
        <Button size="sm" class="h-8 text-xs gap-1.5 shrink-0 cursor-pointer" @click="openCreate('google_drive')">
          <Plus class="h-3.5 w-3.5" />
          <span>添加网盘挂载</span>
        </Button>
      </div>

      <!-- 快捷添加网盘类型胶囊 -->
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="text-[0.6875rem] text-muted-foreground mr-1">快捷挂载：</span>
        <Button
          v-for="opt in DRIVER_OPTIONS"
          :key="opt.value"
          size="sm"
          variant="outline"
          class="h-7 px-2.5 text-[0.6875rem] cursor-pointer"
          @click="openCreate(opt.value)"
        >
          + {{ opt.label }}
        </Button>
      </div>

      <div v-if="loading && !mounts.length" class="py-10 flex items-center justify-center text-xs text-muted-foreground gap-2">
        <Loader2 class="h-4 w-4 animate-spin" />
        <span>正在加载挂载点...</span>
      </div>

      <div
        v-else-if="mounts.length === 0"
        class="py-8 text-center space-y-1 text-xs text-muted-foreground"
      >
        <p class="m-0 font-medium text-foreground/80">尚未添加任何网盘挂载</p>
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="m in mounts"
          :key="m.id"
          class="rounded-lg border border-border/80 bg-background/70 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          :class="{ 'opacity-60': !m.enabled }"
        >
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            <div class="size-8 rounded-md bg-muted flex items-center justify-center shrink-0 text-foreground">
              <Cloud v-if="['google_drive', 'onedrive', 'dropbox', 'aliyundrive', 'baidu_netdisk', 'pan123', 'quark', 's3'].includes(m.driver)" class="size-4" />
              <Globe v-else-if="m.driver === 'webdav'" class="size-4" />
              <Folder v-else-if="m.driver === 'local'" class="size-4" />
              <Server v-else class="size-4" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-semibold text-foreground truncate">{{ m.name }}</span>
                <code class="text-[0.6875rem] px-1.5 py-0.5 rounded bg-muted text-foreground font-mono">{{ m.mount_path }}</code>
                <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5">{{ m.driver_label }}</Badge>
                <Badge v-if="m.public_visible" variant="outline" class="text-[0.625rem] h-4 px-1.5 text-emerald-600 dark:text-emerald-400 border-emerald-500/40">
                  访客可见{{ m.public_download ? '·可下' : '·仅浏览' }}{{ m.public_upload ? '·可传' : '' }}
                </Badge>
              </div>
              <p v-if="m.remark" class="text-[0.6875rem] text-foreground/80 truncate m-0 mt-0.5">{{ m.remark }}</p>
              <div class="text-[0.6875rem] text-muted-foreground truncate mt-0.5">
                <template v-if="m.driver === 'google_drive'">Root Folder ID: {{ m.config?.root_folder_id || 'root' }}</template>
                <template v-else-if="m.driver === 'onedrive'">{{ m.config?.region === 'cn' ? '世纪互联' : '国际版' }} · 根目录 {{ m.config?.root_path || '/' }}</template>
                <template v-else-if="m.driver === 'dropbox'">Dropbox · 根目录 {{ m.config?.root_path || '/' }}</template>
                <template v-else-if="m.driver === 'aliyundrive'">{{ m.config?.drive_type === 'backup' ? '备份盘' : '资源盘' }} · Root: {{ m.config?.root_folder_id || 'root' }}</template>
                <template v-else-if="m.driver === 'baidu_netdisk'">百度网盘 · 根目录 {{ m.config?.root_path || '/' }}</template>
                <template v-else-if="m.driver === 'pan123'">123云盘 · 根目录 ID: {{ m.config?.root_folder_id || '0' }}</template>
                <template v-else-if="m.driver === 'quark'">夸克网盘 · 根目录 FID: {{ m.config?.root_folder_id || '0' }}</template>
                <template v-else-if="m.driver === 's3'">Bucket: {{ m.config?.bucket }} · {{ m.config?.endpoint }}</template>
                <template v-else-if="m.driver === 'webdav'">{{ m.config?.url }} ({{ m.config?.auth_type === 'bearer' ? 'Bearer' : 'Basic' }})</template>
                <template v-else-if="m.driver === 'local'">server/data/drive/{{ m.config?.root_subpath || m.id }}</template>
                <template v-else>{{ m.config?.base_url }}</template>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-end gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2 text-xs gap-1 cursor-pointer"
              :disabled="testingId === m.id"
              @click="handleTestMount(m)"
            >
              <Loader2 v-if="testingId === m.id" class="size-3 animate-spin" />
              <PlugZap v-else class="size-3" />
              <span>测试</span>
            </Button>
            <Switch :checked="m.enabled" @update:checked="toggleMountEnabled(m, $event)" />
            <Button size="sm" variant="ghost" class="h-7 w-7 p-0 cursor-pointer" title="编辑" @click="openEdit(m)">
              <Pencil class="size-3.5" />
            </Button>
            <Button size="sm" variant="ghost" class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer" title="移除" @click="handleDeleteMount(m)">
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 2. 访客访问总开关 -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div class="space-y-0.5">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <ShieldCheck class="size-4 text-primary" />
          <span>允许未登录访客访问公开网盘</span>
        </div>
        <p class="text-[0.6875rem] text-muted-foreground m-0">
          开启后访客可在 <code class="px-1 rounded bg-muted">/drive</code> 访问勾选「访客可见」的网盘。
        </p>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <Button v-if="publicEnabled" size="sm" variant="outline" class="h-7 px-2.5 text-xs gap-1 cursor-pointer" @click="copyDriveUrl">
          <Copy class="size-3" />
          <span>复制 /drive</span>
        </Button>
        <Switch :checked="publicEnabled" :disabled="savingGlobal" @update:checked="toggleGlobalPublic" />
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 3. 独立 WebDAV 服务端多账号管理 -->
    <div class="space-y-3.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div class="flex items-center gap-2">
            <Users class="h-4 w-4 text-primary shrink-0" />
            <h3 class="text-xs font-semibold text-foreground m-0">独立 WebDAV 服务端账号</h3>
            <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-mono">{{ webdavAccounts.length }}</Badge>
          </div>
          <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
            为 Finder / Infuse / RaiDrive / Rclone 分配独立 WebDAV 账号、可见网盘与读写删权限。
          </p>
        </div>
        <Button size="sm" class="h-8 text-xs gap-1.5 shrink-0 cursor-pointer" @click="openCreateWebDav">
          <Plus class="h-3.5 w-3.5" />
          <span>新建 WebDAV 账号</span>
        </Button>
      </div>

      <!-- WebDAV 连接地址提示栏 -->
      <div class="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2 text-xs">
        <span class="text-muted-foreground shrink-0">WebDAV 服务地址：</span>
        <code class="font-mono text-foreground text-[0.6875rem] truncate flex-1">{{ webdavEndpointUrl }}</code>
        <Button size="sm" variant="outline" class="h-7 px-2.5 text-[0.6875rem] gap-1 shrink-0 cursor-pointer" @click="copyText(webdavEndpointUrl, 'WebDAV 服务地址')">
          <Copy class="size-3" />
          <span>复制地址</span>
        </Button>
      </div>

      <div v-if="loadingWebdav && !webdavAccounts.length" class="py-8 flex items-center justify-center text-xs text-muted-foreground gap-2">
        <Loader2 class="h-4 w-4 animate-spin" />
        <span>加载 WebDAV 账号中...</span>
      </div>

      <div
        v-else-if="webdavAccounts.length === 0"
        class="py-6 text-center text-xs text-muted-foreground"
      >
        尚未创建独立 WebDAV 账号
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="acc in webdavAccounts"
          :key="acc.id"
          class="rounded-lg border border-border/80 bg-background/70 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          :class="{ 'opacity-60': !acc.enabled }"
        >
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-xs font-semibold font-mono text-foreground">{{ acc.username }}</span>
              <code class="text-[0.6875rem] px-1.5 py-0.5 rounded bg-muted text-foreground font-mono">根: {{ acc.root_path }}</code>
              <Badge v-if="acc.can_read" variant="secondary" class="text-[0.625rem] h-4 px-1.5">读取</Badge>
              <Badge v-if="acc.can_write" variant="outline" class="text-[0.625rem] h-4 px-1.5 border-sky-500/40 text-sky-600 dark:text-sky-400">写入/上传</Badge>
              <Badge v-if="acc.can_delete" variant="outline" class="text-[0.625rem] h-4 px-1.5 border-destructive/40 text-destructive">删除</Badge>
            </div>
            <div class="text-[0.6875rem] text-muted-foreground truncate">
              可见网盘：{{ getMountNamesByIds(acc.allowed_mount_ids) }}
              <span v-if="acc.remark"> · 备注：{{ acc.remark }}</span>
            </div>
          </div>
          <div class="flex items-center justify-end gap-1.5 shrink-0">
            <Switch :checked="acc.enabled" @update:checked="toggleWebDavEnabled(acc, $event)" />
            <Button size="sm" variant="ghost" class="h-7 w-7 p-0 cursor-pointer" title="编辑" @click="openEditWebDav(acc)">
              <Pencil class="size-3.5" />
            </Button>
            <Button size="sm" variant="ghost" class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer" title="删除" @click="handleDeleteWebDavAccount(acc)">
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <!-- 新增 / 编辑挂载点弹窗（右上角纯图标挂载教程按钮，与关闭图标严格等高对齐） -->
    <Dialog :open="showDialog" @update:open="showDialog = $event">
      <DialogContent class="w-[calc(100%-2rem)] max-w-xl max-h-[90vh] flex flex-col">
        <button
          type="button"
          class="absolute right-10 top-4 inline-flex items-center justify-center rounded-md transition-opacity focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
          :class="showTutorial ? 'text-primary opacity-100' : 'text-muted-foreground opacity-70 hover:opacity-100 hover:text-foreground'"
          :title="showTutorial ? '收起挂载教程' : '查看当前网盘挂载教程'"
          @click="showTutorial = !showTutorial"
        >
          <HelpCircle class="h-4 w-4" />
          <span class="sr-only">挂载教程</span>
        </button>

        <DialogHeader class="shrink-0 pr-12">
          <DialogTitle class="text-sm">{{ editingId ? '编辑网盘挂载' : '添加网盘挂载' }}</DialogTitle>
          <DialogDescription class="sr-only">配置网盘名称、备注与连接凭据</DialogDescription>
        </DialogHeader>

        <div class="flex-1 overflow-y-auto space-y-3 py-2 text-xs px-1">
          <!-- 当前所选网盘挂载教程面板 -->
          <div
            v-if="showTutorial && currentTutorial"
            class="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2 text-xs"
          >
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="font-semibold text-foreground flex items-center gap-1.5">
                <BookOpen class="size-3.5 text-primary" />
                <span>{{ currentTutorial.title }}</span>
              </div>
              <a
                v-if="currentTutorial.link"
                :href="currentTutorial.link.url"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-[0.6875rem] text-primary hover:underline font-medium"
              >
                <span>{{ currentTutorial.link.label }}</span>
                <ExternalLink class="size-3" />
              </a>
            </div>
            <ol class="list-decimal pl-4 space-y-1 text-[0.6875rem] text-foreground/85 leading-relaxed m-0">
              <li v-for="(step, idx) in currentTutorial.steps" :key="idx">{{ step }}</li>
            </ol>
            <p v-if="currentTutorial.tip" class="text-[0.6875rem] text-muted-foreground m-0 pt-1 border-t border-primary/15">
              提示：{{ currentTutorial.tip }}
            </p>
          </div>

          <div class="space-y-1">
            <label class="font-medium text-foreground">存储驱动类型</label>
            <Select :model-value="form.driver" :disabled="Boolean(editingId)" @update:model-value="form.driver = $event as DriveDriverType">
              <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="opt in DRIVER_OPTIONS" :key="opt.value" :value="opt.value">
                  {{ opt.label }} — {{ opt.desc }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1">
              <label class="font-medium text-foreground">网盘显示名称 <span class="text-destructive">*</span></label>
              <Input v-model="form.name" placeholder="例如：影视资源盘 / 个人工作盘" class="h-8 text-xs" />
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">虚拟挂载路径 <span class="text-destructive">*</span></label>
              <Input v-model="form.mount_path" placeholder="/GoogleDrive" class="h-8 text-xs font-mono" />
            </div>
          </div>

          <div class="space-y-1">
            <label class="font-medium text-foreground">网盘备注 <span class="text-muted-foreground font-normal">(选填，展示在网盘侧边栏与顶部)</span></label>
            <Input v-model="form.remark" placeholder="例如：存放学习资料、电影音乐或公开分享包" class="h-8 text-xs" />
          </div>

          <!-- Google Drive 专属字段 -->
          <template v-if="form.driver === 'google_drive'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">Client ID <span class="text-destructive">*</span></label>
                <Input v-model="form.client_id" placeholder="xxxx.apps.googleusercontent.com" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">Client Secret <span class="text-destructive">*</span></label>
                <Input v-model="form.client_secret" type="password" placeholder="GOCSPX-..." class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">Refresh Token <span class="text-destructive">*</span></label>
              <Input v-model="form.refresh_token" type="password" placeholder="1//0..." class="h-8 text-xs font-mono" />
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">根文件夹 ID（默认 root）</label>
              <Input v-model="form.root_folder_id" placeholder="root 或 Google Drive 文件夹 ID" class="h-8 text-xs font-mono" />
            </div>
          </template>

          <!-- Microsoft OneDrive 专属字段 -->
          <template v-else-if="form.driver === 'onedrive'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">应用 Client ID <span class="text-destructive">*</span></label>
                <Input v-model="form.client_id" placeholder="Azure 应用 (客户端) ID" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">Client Secret（机密客户端选填）</label>
                <Input v-model="form.client_secret" type="password" placeholder="客户端密码" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">Refresh Token <span class="text-destructive">*</span></label>
              <Input v-model="form.refresh_token" type="password" placeholder="M.C5..." class="h-8 text-xs font-mono" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div class="space-y-1">
                <label class="font-medium text-foreground">区域</label>
                <Select :model-value="form.region" @update:model-value="form.region = $event as any">
                  <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="global">国际版 (Global)</SelectItem>
                    <SelectItem value="cn">世纪互联 (21Vianet)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">Tenant</label>
                <Input v-model="form.tenant" placeholder="common" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">根目录</label>
                <Input v-model="form.root_path" placeholder="/" class="h-8 text-xs font-mono" />
              </div>
            </div>
          </template>

          <!-- Dropbox 专属字段 -->
          <template v-else-if="form.driver === 'dropbox'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">App Key (Client ID)</label>
                <Input v-model="form.client_id" placeholder="Dropbox App Key" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">App Secret (Client Secret)</label>
                <Input v-model="form.client_secret" type="password" placeholder="Dropbox App Secret" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">Refresh Token（推荐，长期有效）</label>
                <Input v-model="form.refresh_token" type="password" placeholder="通过下方 OAuth 助手换取" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">根目录</label>
                <Input v-model="form.root_path" placeholder="/" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">或直接填写短期 Access Token（可选）</label>
              <Input v-model="form.access_token" type="password" placeholder="sl.B..." class="h-8 text-xs font-mono" />
            </div>
          </template>

          <!-- 阿里云盘 OpenAPI 专属字段 -->
          <template v-else-if="form.driver === 'aliyundrive'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">Client ID</label>
                <Input v-model="form.client_id" placeholder="阿里云盘开放平台 Client ID" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">Client Secret</label>
                <Input v-model="form.client_secret" type="password" placeholder="Client Secret" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">Refresh Token（自动刷新）</label>
              <Input v-model="form.refresh_token" type="password" placeholder="eyJhbGci..." class="h-8 text-xs font-mono" />
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">或直接填写 Access Token（选填）</label>
              <Input v-model="form.access_token" type="password" placeholder="直接填写 Bearer Token 时可留空上方 OAuth 字段" class="h-8 text-xs font-mono" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">云盘空间</label>
                <Select :model-value="form.drive_type" @update:model-value="form.drive_type = $event as any">
                  <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="resource">资源盘 (resource)</SelectItem>
                    <SelectItem value="backup">备份盘 (backup)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">根文件夹 ID（默认 root）</label>
                <Input v-model="form.root_folder_id" placeholder="root" class="h-8 text-xs font-mono" />
              </div>
            </div>
          </template>

          <!-- 百度网盘 OpenAPI 专属字段 -->
          <template v-else-if="form.driver === 'baidu_netdisk'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">AppKey (Client ID)</label>
                <Input v-model="form.client_id" placeholder="百度开放平台 AppKey" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">SecretKey (Client Secret)</label>
                <Input v-model="form.client_secret" type="password" placeholder="SecretKey" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">Refresh Token</label>
              <Input v-model="form.refresh_token" type="password" placeholder="百度 OAuth Refresh Token" class="h-8 text-xs font-mono" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">或直接填写 Access Token（选填）</label>
                <Input v-model="form.access_token" type="password" placeholder="121.xxxx..." class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">根目录</label>
                <Input v-model="form.root_path" placeholder="/" class="h-8 text-xs font-mono" />
              </div>
            </div>
          </template>

          <!-- 123云盘开放平台专属字段 -->
          <template v-else-if="form.driver === 'pan123'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">Client ID <span class="text-destructive">*</span></label>
                <Input v-model="form.client_id" placeholder="123云盘开放平台 Client ID" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">Client Secret <span class="text-destructive">*</span></label>
                <Input v-model="form.client_secret" type="password" placeholder="Client Secret" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">根文件夹 ID（0 表示网盘根目录）</label>
              <Input v-model="form.root_folder_id" placeholder="0" class="h-8 text-xs font-mono" />
            </div>
          </template>

          <!-- 夸克网盘专属字段 -->
          <template v-else-if="form.driver === 'quark'">
            <div class="space-y-1">
              <label class="font-medium text-foreground">网页端 Cookie <span class="text-destructive">*</span></label>
              <Input v-model="form.cookie" type="password" placeholder="从 pan.quark.cn 浏览器开发者工具复制完整 Cookie" class="h-8 text-xs font-mono" />
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">根文件夹 FID（0 表示网盘根目录）</label>
              <Input v-model="form.root_folder_id" placeholder="0" class="h-8 text-xs font-mono" />
            </div>
          </template>

          <!-- 内置 OAuth2 Refresh Token 换取助手（Google Drive / OneDrive / Dropbox 共用） -->
          <div
            v-if="form.driver === 'google_drive' || form.driver === 'onedrive' || form.driver === 'dropbox'"
            class="rounded-lg border border-border/70 bg-muted/25 p-3 space-y-2"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-medium text-foreground flex items-center gap-1.5">
                <KeyRound class="size-3.5 text-primary" />
                <span>OAuth2 授权码一键换取 Refresh Token</span>
              </span>
              <a
                v-if="oauthAuthorizeUrl"
                :href="oauthAuthorizeUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-[0.6875rem] text-primary hover:underline font-medium"
              >
                <span>1. 打开官方授权页</span>
                <ExternalLink class="size-3" />
              </a>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input v-model="oauthRedirectUri" placeholder="Redirect URI (如 http://localhost)" class="h-7 text-[0.6875rem] font-mono bg-background" />
              <div class="flex gap-1.5">
                <Input v-model="oauthCode" placeholder="2. 粘贴回调地址里的 code=..." class="h-7 text-[0.6875rem] font-mono bg-background flex-1" />
                <Button size="sm" variant="secondary" class="h-7 px-2.5 text-[0.6875rem] shrink-0 cursor-pointer" :disabled="exchangingOAuth" @click="handleExchangeOAuth">
                  <Loader2 v-if="exchangingOAuth" class="size-3 animate-spin" />
                  <span v-else>换取</span>
                </Button>
              </div>
            </div>
          </div>

          <!-- S3 / R2 / OSS 专属字段 -->
          <template v-if="form.driver === 's3'">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div class="space-y-1 sm:col-span-2">
                <label class="font-medium text-foreground">Endpoint 地址 <span class="text-destructive">*</span></label>
                <Input v-model="form.endpoint" placeholder="https://<account>.r2.cloudflarestorage.com" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">Region</label>
                <Input v-model="form.s3_region" placeholder="auto" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">Access Key ID <span class="text-destructive">*</span></label>
                <Input v-model="form.access_key_id" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">Secret Access Key <span class="text-destructive">*</span></label>
                <Input v-model="form.secret_access_key" type="password" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">Bucket 名称 <span class="text-destructive">*</span></label>
                <Input v-model="form.bucket" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">子目录前缀（可选）</label>
                <Input v-model="form.prefix" placeholder="drive/files" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">自定义公网 CDN 域名（可选，填写后直接输出直链）</label>
              <Input v-model="form.public_domain" placeholder="https://cdn.yourdomain.com" class="h-8 text-xs font-mono" />
            </div>
            <div class="flex items-center justify-between pt-1">
              <span class="text-muted-foreground">启用 Path-Style（MinIO / 自建对象存储建议开启）</span>
              <Switch :checked="form.force_path_style" @update:checked="form.force_path_style = $event" />
            </div>
          </template>

          <!-- WebDAV 专属字段（含常见服务快捷预设与 Basic / Bearer 认证） -->
          <template v-else-if="form.driver === 'webdav'">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[0.6875rem] text-muted-foreground">常用预设：</span>
              <button
                v-for="p in WEBDAV_PRESETS"
                :key="p.label"
                type="button"
                class="px-2 py-0.5 rounded border border-border bg-muted/40 hover:bg-muted text-[0.6875rem] text-foreground cursor-pointer"
                @click="applyWebDavPreset(p)"
              >
                {{ p.label }}
              </button>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">WebDAV 地址 <span class="text-destructive">*</span></label>
              <Input v-model="form.url" placeholder="https://dav.jianguoyun.com/dav/" class="h-8 text-xs font-mono" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">认证方式</label>
                <Select :model-value="form.webdav_auth_type" @update:model-value="form.webdav_auth_type = $event as any">
                  <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="basic">Basic 账号 / 应用密码（默认）</SelectItem>
                    <SelectItem value="bearer">Bearer Token</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">根目录</label>
                <Input v-model="form.root_path" placeholder="/" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div v-if="form.webdav_auth_type === 'bearer'" class="space-y-1">
              <label class="font-medium text-foreground">Bearer Token</label>
              <Input v-model="form.token" type="password" placeholder="WebDAV 访问令牌" class="h-8 text-xs font-mono" />
            </div>
            <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium text-foreground">用户名</label>
                <Input v-model="form.username" placeholder="邮箱或用户名" class="h-8 text-xs" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">密码 / 应用专用密码</label>
                <Input v-model="form.password" type="password" placeholder="如坚果云应用密码" class="h-8 text-xs" />
              </div>
            </div>
          </template>

          <!-- 本机存储专属字段 -->
          <template v-else-if="form.driver === 'local'">
            <div class="space-y-1">
              <label class="font-medium text-foreground">子目录名称（自动隔离于 server/data/drive/ 下）</label>
              <Input v-model="form.root_subpath" placeholder="留空自动按挂载 ID 建目录，或填 public-files" class="h-8 text-xs font-mono" />
            </div>
          </template>

          <!-- OpenList / AList 专属字段 -->
          <template v-else-if="form.driver === 'openlist'">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div class="space-y-1 sm:col-span-2">
                <label class="font-medium text-foreground">OpenList 服务地址 <span class="text-destructive">*</span></label>
                <Input v-model="form.base_url" placeholder="https://pan.yourdomain.com" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="font-medium text-foreground">根目录</label>
                <Input v-model="form.root_path" placeholder="/" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">认证方式</label>
              <Select :model-value="form.auth_mode" @update:model-value="form.auth_mode = $event as OpenListAuthMode">
                <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="token">API Token</SelectItem>
                  <SelectItem value="password">账号密码</SelectItem>
                  <SelectItem value="guest">访客免密</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div v-if="form.auth_mode === 'token'" class="space-y-1">
              <label class="font-medium text-foreground">API Token</label>
              <Input v-model="form.token" type="password" placeholder="openlist-..." class="h-8 text-xs font-mono" />
            </div>
            <div v-if="form.auth_mode === 'password'" class="grid grid-cols-2 gap-2">
              <Input v-model="form.username" placeholder="用户名" class="h-8 text-xs" />
              <Input v-model="form.password" type="password" placeholder="密码" class="h-8 text-xs" />
            </div>
          </template>

          <div class="space-y-2 pt-2 border-t border-border/60">
            <div class="flex items-center justify-between">
              <span class="text-foreground font-medium">允许未登录访客在公开模式下查看此网盘</span>
              <Switch :checked="form.public_visible" @update:checked="form.public_visible = $event" />
            </div>
            <div v-if="form.public_visible" class="rounded-lg border border-border/70 bg-muted/20 p-2.5 space-y-2">
              <div class="flex items-center justify-between">
                <div>
                  <div class="text-foreground">允许公开用户下载与在线预览（图片/音乐/视频/文本）</div>
                  <div class="text-[0.625rem] text-muted-foreground">关闭后访客仅能浏览文件名列表，无法下载或播放</div>
                </div>
                <Switch :checked="form.public_download" @update:checked="form.public_download = $event" />
              </div>
              <div class="flex items-center justify-between">
                <div>
                  <div class="text-foreground">允许公开用户向此网盘上传文件</div>
                  <div class="text-[0.625rem] text-muted-foreground">开启后未登录访客可往当前网盘上传文件（单 IP 频控保护，不支持删除）</div>
                </div>
                <Switch :checked="form.public_upload" @update:checked="form.public_upload = $event" />
              </div>
            </div>
            <div class="flex items-center justify-between">
              <span class="text-foreground">启用该挂载点</span>
              <Switch :checked="form.enabled" @update:checked="form.enabled = $event" />
            </div>
          </div>
        </div>

        <DialogFooter class="shrink-0">
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs cursor-pointer" :disabled="savingMount" @click="handleSaveMount">
            <Loader2 v-if="savingMount" class="size-3.5 animate-spin mr-1" />
            <span>{{ savingMount ? '保存中...' : '保存挂载' }}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 新建 / 编辑独立 WebDAV 账号弹窗 -->
    <Dialog :open="showWebdavDialog" @update:open="showWebdavDialog = $event">
      <DialogContent class="w-[calc(100%-2rem)] max-w-lg max-h-[88vh] flex flex-col">
        <DialogHeader class="shrink-0">
          <DialogTitle class="text-sm">{{ editingWebdavId ? '编辑 WebDAV 账号' : '新建 WebDAV 账号' }}</DialogTitle>
          <DialogDescription class="sr-only">创建专属 WebDAV 账密并限定挂载网盘与权限</DialogDescription>
        </DialogHeader>

        <div class="flex-1 overflow-y-auto space-y-3 py-2 text-xs px-1">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1">
              <label class="font-medium text-foreground">用户名 <span class="text-destructive">*</span></label>
              <Input v-model="webdavForm.username" placeholder="例如：infuse / family" class="h-8 text-xs font-mono" />
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">
                密码 <span v-if="!editingWebdavId" class="text-destructive">*</span>
                <span v-else class="text-muted-foreground font-normal">(留空不修改)</span>
              </label>
              <Input v-model="webdavForm.password" type="password" placeholder="至少 6 位" class="h-8 text-xs font-mono" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1">
              <label class="font-medium text-foreground">起始根目录</label>
              <Input v-model="webdavForm.root_path" placeholder="/ 或 /Media" class="h-8 text-xs font-mono" />
            </div>
            <div class="space-y-1">
              <label class="font-medium text-foreground">账号备注</label>
              <Input v-model="webdavForm.remark" placeholder="例如：客厅电视 Infuse 只读" class="h-8 text-xs" />
            </div>
          </div>

          <!-- 快速选择起始根路径 -->
          <div v-if="mounts.length > 0" class="flex flex-wrap items-center gap-1.5">
            <span class="text-[0.6875rem] text-muted-foreground">快速设为根目录：</span>
            <button
              type="button"
              class="px-2 py-0.5 rounded border border-border bg-muted/40 hover:bg-muted text-[0.6875rem] font-mono cursor-pointer"
              @click="webdavForm.root_path = '/'"
            >
              / (全部)
            </button>
            <button
              v-for="m in mounts"
              :key="m.id"
              type="button"
              class="px-2 py-0.5 rounded border border-border bg-muted/40 hover:bg-muted text-[0.6875rem] cursor-pointer"
              @click="webdavForm.root_path = m.mount_path"
            >
              {{ m.name }} ({{ m.mount_path }})
            </button>
          </div>

          <!-- 可挂载网盘白名单 -->
          <div class="space-y-1.5">
            <label class="font-medium text-foreground">允许访问的网盘（不选表示不限，可按起始根目录访问全部启用网盘）</label>
            <div v-if="mounts.length === 0" class="text-[0.6875rem] text-muted-foreground">暂无已挂载网盘</div>
            <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <label
                v-for="m in mounts"
                :key="m.id"
                class="flex items-center gap-2 rounded-md border px-2.5 py-1.5 cursor-pointer transition-colors"
                :class="webdavForm.allowed_mount_ids.includes(m.id) ? 'border-primary bg-primary/5' : 'border-border/70 bg-background hover:bg-muted/30'"
              >
                <input
                  type="checkbox"
                  class="accent-primary cursor-pointer"
                  :checked="webdavForm.allowed_mount_ids.includes(m.id)"
                  @change="toggleAllowedMountId(m.id)"
                />
                <span class="truncate text-foreground">{{ m.name }}</span>
                <code class="text-[0.625rem] text-muted-foreground font-mono ml-auto">{{ m.mount_path }}</code>
              </label>
            </div>
          </div>

          <!-- 细粒度权限控制 -->
          <div class="rounded-lg border border-border/70 bg-muted/20 p-3 space-y-2">
            <div class="font-medium text-foreground">账号权限配置</div>
            <div class="flex items-center justify-between">
              <span class="text-muted-foreground">读取与下载（浏览目录、流式播放视频/音乐、下载文件）</span>
              <Switch :checked="webdavForm.can_read" @update:checked="webdavForm.can_read = $event" />
            </div>
            <div class="flex items-center justify-between">
              <span class="text-muted-foreground">写入与上传（上传文件、新建文件夹、重命名）</span>
              <Switch :checked="webdavForm.can_write" @update:checked="webdavForm.can_write = $event" />
            </div>
            <div class="flex items-center justify-between">
              <span class="text-muted-foreground">删除权限（允许删除文件与文件夹）</span>
              <Switch :checked="webdavForm.can_delete" @update:checked="webdavForm.can_delete = $event" />
            </div>
            <div class="flex items-center justify-between pt-1 border-t border-border/50">
              <span class="text-foreground">启用该 WebDAV 账号</span>
              <Switch :checked="webdavForm.enabled" @update:checked="webdavForm.enabled = $event" />
            </div>
          </div>
        </div>

        <DialogFooter class="shrink-0">
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showWebdavDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs cursor-pointer" :disabled="savingWebdav" @click="handleSaveWebDavAccount">
            <Loader2 v-if="savingWebdav" class="size-3.5 animate-spin mr-1" />
            <span>保存账号</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>

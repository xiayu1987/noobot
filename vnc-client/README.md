# Noobot VNC

在连接器中选择 Desktop / VNC。默认端口 5900，使用 RFB 3.8 和 VNC Authentication（1–8 个可打印 ASCII 字符）。支持 ZRLE、Hextile、Raw、CopyRect、DesktopSize。服务端必须允许客户端设置 RGBX 像素格式。

transportMode 默认 auto：服务端先发 RFB 时要求 vencrypt（VeNCrypt 0.2 X509Vnc），否则尝试 direct-tls。均要求可信证书，支持 serverName，不降级到明文。传统 VNC 使用 ssh-tunnel，或使用自行维护的 local-tunnel（仅 127.0.0.1 或 ::1）。隧道模式不要填 serverName。

## macOS 屏幕共享 / 传统 VNC

1. 在 Mac 开启屏幕共享并允许 VNC 查看器使用密码控制。开启远程登录，仅授权必要用户。SSH 需允许密码登录及本机端口转发。
2. 选择 ssh-tunnel，host 填 Mac 地址，port 填 5900，password 填独立的 VNC 密码。sshPort 默认 22，sshUsername、sshPassword 填远程登录账号。隧道不会授予 SFTP 文件操作权限。
3. 在目标机可信终端执行 `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256`，将与 SSH 协商算法对应的 SHA256:… 填到 sshHostKeySha256。若使用其他算法，核对相应公钥。指纹不符时停止连接并核查，不跳过校验。
4. 隧道只连接该主机上的 127.0.0.1:port。先用只读模式验证截图，再按需测试输入。Apple 3.889 按 RFB 3.8 协商，需要传统 VNC 认证，不支持仅 ARD 账号认证。其他平台可按实际服务端端口配置。

capture 支持 afterRevision、timeoutMs（1–60000，默认 10000）及 region（x,y,width,height）。新增 move、scroll（steps 正数向上）和 drag（toX,toY）。sent 只说明已发出输入。

shared 默认开启。viewOnly 开启时只允许 status、capture，拒绝键鼠输入和文件传输。type 发送 Unicode 键符，实际输入依赖服务端；key 支持 Command、Option，不自动转换 Ctrl。Tight 的 JPEG 解码需要 sharp。上传和下载使用独立 SFTP 账号及主机密钥校验。

在仓库根目录运行 `npm test -w @noobot/vnc-client`。测试通过回环 TCP 上的模拟服务执行，不连接外部桌面。

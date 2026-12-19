# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Apply Noobot's TLS policy to the pinned Apache-2.0 option of libadb 3.1.1."""
import hashlib
import io
from pathlib import Path
import sys
import zipfile


def harden(name, text):
    if name == 'KeyPair.java':
        return text.replace('final class KeyPair {', '''final class KeyPair {
    javax.net.ssl.X509TrustManager trust;''')
    if name == 'AbsAdbConnectionManager.java':
        return text.replace('    private KeyPair getAdbKeyPair() {', '''    protected abstract javax.net.ssl.X509TrustManager peerTrust();
    private KeyPair getAdbKeyPair() {''').replace(
            'return new KeyPair(Objects.requireNonNull(getPrivateKey()), Objects.requireNonNull(getCertificate()));',
            '''KeyPair pair = new KeyPair(Objects.requireNonNull(getPrivateKey()), Objects.requireNonNull(getCertificate()));
        pair.trust = Objects.requireNonNull(peerTrust());
        return pair;''')
    if name == 'SslUtils.java':
        text = text[:text.index('    @SuppressLint("TrustAll')] + '}\n'
        start = text.index('    private static boolean customConscrypt')
        end = text.index('    @NonNull\n    private static KeyManager')
        return text[:start] + '''    public static boolean isCustomConscrypt() { return true; }
    public static SSLContext getSslContext(KeyPair pair) throws NoSuchAlgorithmException, KeyManagementException {
        SSLContext context = SSLContext.getInstance("TLSv1.3", org.conscrypt.Conscrypt.newProvider());
        context.init(new KeyManager[]{getKeyManager(pair)},
            new X509TrustManager[]{java.util.Objects.requireNonNull(pair.trust)}, new SecureRandom());
        return context;
    }
''' + text[end:]
    if name == 'AdbConnection.java':
        start = text.index('case AdbProtocol.A_AUTH: {')
        end = text.index('synchronized (AdbConnection.this)', text.index('case AdbProtocol.A_CNXN: {', start))
        text = text[:start] + '''case AdbProtocol.A_AUTH:
                            throw new IOException("ADB requires TLS");
                        case AdbProtocol.A_CNXN: {
                            if (!mIsTls || mConnectionEstablished) throw new IOException("Unexpected CNXN");
                            ''' + text[end:]
        return text.replace('case AdbProtocol.A_STLS: {', '''case AdbProtocol.A_STLS: {
                            if (mIsTls) throw new IOException("Repeated STLS");''').replace(
            'tlsSocket.startHandshake();', 'tlsSocket.setEnabledProtocols(new String[]{"TLSv1.3"});\n                                tlsSocket.startHandshake();')
    if name == 'PairingAuthCtx.java':
        start = text.index('import io.github.muntashirakon.crypto.spake2.Spake2Context;')
        end = text.index('\n', text.index('import io.github.muntashirakon.crypto.spake2.Spake2Role;'))
        text = text[:start] + 'import dev.noobot.mobile.AdbPairingCrypto;' + text[end:]
        text = text.replace('Spake2Context', 'AdbPairingCrypto').replace(
            'Spake2Role.Alice', 'true').replace('Spake2Role.Bob', 'false')
        start = text.index('        HKDFBytesGenerator hkdf')
        end = text.index('        return true;', start)
        derive = ''.join('    ' + line for line in text[start:end].splitlines(True))
        return text[:start] + '        try {\n' + derive + '''        } finally {
            Arrays.fill(keyMaterial, (byte) 0);
        }
''' + text[end:]
    if name == 'PairingConnectionCtx.java':
        return text.replace('Log.d(TAG, theirPeerInfo.toString());', '').replace(
            'sslSocket.startHandshake();', 'sslSocket.setEnabledProtocols(new String[]{"TLSv1.3"});\n        sslSocket.startHandshake();')
    return text


data = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(data).hexdigest() != 'db7a5ace384ea64d44be01fe28574f1aaccde97f1336e67e35f56fa7ad998b9c':
    raise ValueError('Unexpected libadb source digest')
with zipfile.ZipFile(io.BytesIO(data)) as archive:
    for entry in archive.namelist():
        if not entry.endswith('.java'):
            continue
        dest = Path(sys.argv[2]) / entry
        dest.parent.mkdir(parents=True, exist_ok=True)
        original = archive.read(entry).decode('utf-8')
        source = harden(dest.name, original)
        if source != original:
            source = '// Modified by Noobot for TLS, privacy and BoringSSL pairing.\n' + source
        dest.write_text(source, encoding='utf-8')

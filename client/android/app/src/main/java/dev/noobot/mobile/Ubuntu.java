/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Network;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import java.io.*;
import java.net.InetAddress;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.channels.OverlappingFileLockException;
import java.nio.file.StandardOpenOption;
import java.util.concurrent.TimeUnit;
import java.util.Set;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;

final class Ubuntu {
    private static File file(Context c, String name) { return new File(c.getFilesDir(), name); }
    static boolean bundled(Context c) {
        String lib = c.getApplicationInfo().nativeLibraryDir;
        return new File(lib, "libproot.so").isFile() && new File(lib, "libloader.so").isFile();
    }
    private static void remove(Path root) throws IOException {
        if (!Files.exists(root, LinkOption.NOFOLLOW_LINKS)) return;
        Files.walkFileTree(root, new SimpleFileVisitor<Path>() {
            public FileVisitResult visitFile(Path p, BasicFileAttributes a) throws IOException { Files.delete(p); return FileVisitResult.CONTINUE; }
            public FileVisitResult postVisitDirectory(Path p, IOException e) throws IOException { if(e!=null) throw e; Files.delete(p); return FileVisitResult.CONTINUE; }
        });
    }
    private static void run(Context c, ProcessBuilder builder) throws Exception {
        File log=file(c,"ubuntu.log");
        Process p=builder.directory(c.getFilesDir()).redirectErrorStream(true).redirectOutput(log).start();
        if (!p.waitFor(1200,TimeUnit.SECONDS)) { p.destroyForcibly().waitFor(); throw new IOException(Strings.text(R.string.ubuntu_timeout)); }
        if (p.exitValue()!=0) throw new IOException(Strings.text(R.string.ubuntu_exit, p.exitValue()));
    }
    static void watchNetwork(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
            @Override public void onLinkPropertiesChanged(Network network, LinkProperties properties) {
                File root = file(c,"ubuntu");
                if (!root.isDirectory() || !network.equals(cm.getActiveNetwork())) return;
                try { dns(c,root); }
                catch (IOException e) { android.util.Log.w("NoobotUbuntu","DNS refresh deferred",e); }
            }
        });
    }
    private static void dns(Context c, File root) throws IOException {
        ConnectivityManager cm=c.getSystemService(ConnectivityManager.class);
        Network network=cm.getActiveNetwork();
        LinkProperties lp=network==null?null:cm.getLinkProperties(network);
        if(lp==null || lp.getDnsServers().isEmpty()) throw new IOException(Strings.text(R.string.dns));
        StringBuilder text=new StringBuilder();
        for(InetAddress ip:lp.getDnsServers()) text.append("nameserver ").append(ip.getHostAddress()).append('\n');
        Path etc=new File(root,"etc").toPath();
        if(!Files.isDirectory(root.toPath(),LinkOption.NOFOLLOW_LINKS) || !Files.isDirectory(etc,LinkOption.NOFOLLOW_LINKS)) throw new IOException(Strings.text(R.string.invalid_etc));
        Path tmp=Files.createTempFile(etc,"dns",".tmp");
        try {
            Files.write(tmp,text.toString().getBytes());
            Files.move(tmp,etc.resolve("resolv.conf"),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(tmp); }
    }
    enum Action { ENABLE, INSTALL, EXTRAS, UPGRADE, UNINSTALL, REMOVE_EXTRAS }
    static final Set<String> OPTIONAL = Collections.unmodifiableSet(new LinkedHashSet<>(Arrays.asList(
            "libreoffice-writer", "libreoffice-calc", "libreoffice-impress",
            "python3", "python3-pip", "git", "jq", "npm", "ffmpeg", "imagemagick", "curl", "wget",
            "zip", "unzip", "sqlite3", "ripgrep", "nano", "vim", "build-essential")));

    static String packageCommand(Action action, Set<String> selected) {
        boolean edit = action == Action.EXTRAS || action == Action.REMOVE_EXTRAS;
        if (edit == selected.isEmpty() || !OPTIONAL.containsAll(selected))
            throw new IllegalArgumentException("Invalid Ubuntu package selection");
        String base="ca-certificates nodejs bash";
        String apt="apt-get -o Acquire::Retries=2 --no-remove -y --no-install-recommends ";
        String names=String.join(" ",selected);
        switch(action) {
            case INSTALL: return "dpkg --configure -a || "+apt+"-f install; "+apt+"-f install "+base;
            case EXTRAS: return apt+"install "+names;
            case UPGRADE: return apt+"--only-upgrade install "+base+" "+String.join(" ",OPTIONAL);
            case REMOVE_EXTRAS:
                return "plan=$(apt-get -s remove "+names+"); if echo \"$plan\" | grep '^Remv ' | grep -Ev '^Remv ("
                        +String.join("|",selected)+") '; then exit 2; fi; apt-get -y remove "+names;
            default: throw new IllegalArgumentException(action.name());
        }
    }
    static boolean ready(Context c) {
        return file(c,"ubuntu.ready").isFile() && bundled(c)
                && file(c,"ubuntu/usr/bin/node").isFile() && file(c,"ubuntu/usr/bin/bash").isFile();
    }
    static Set<String> installedPackages(Context c) throws IOException {
        return readInstalled(file(c,"ubuntu/var/lib/dpkg/status"));
    }
    static Set<String> readInstalled(File status) throws IOException {
        Set<String> installed = new java.util.HashSet<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                new FileInputStream(status), java.nio.charset.StandardCharsets.UTF_8))) {
            String packageName = null;
            String packageStatus = null;
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isEmpty()) {
                    recordPackage(installed, packageName, packageStatus);
                    packageName = null;
                    packageStatus = null;
                } else if (line.startsWith("Package: ")) packageName = line.substring(9).trim();
                else if (line.startsWith("Status: ")) packageStatus = line.substring(8).trim();
            }
            recordPackage(installed, packageName, packageStatus);
        }
        if (installed.isEmpty()) throw new IOException(Strings.text(R.string.empty_packages));
        return installed;
    }
    private static void recordPackage(Set<String> installed, String name, String status) throws IOException {
        if (name == null && status == null) return;
        if (name == null || name.isEmpty() || status == null) throw new IOException(Strings.text(R.string.empty_packages));
        if (status.endsWith(" ok installed")) installed.add(name);
    }
    private static final java.util.concurrent.Semaphore access = new java.util.concurrent.Semaphore(1);
    static void withAccess(RunnableTask task) throws Exception {
        if (!access.tryAcquire()) throw new IOException(Strings.text(R.string.ubuntu_busy));
        try { task.run(); } finally { access.release(); }
    }
    interface RunnableTask { void run() throws Exception; }

    static ProcessBuilder terminal(Context c) {
        return proot(c, true, "USER=root", "LOGNAME=root", "SHELL=/bin/bash",
                "TERM=xterm-256color", "LANG=C.UTF-8", "/bin/bash", "-il");
    }

    private static ProcessBuilder proot(Context c, boolean interactive, String... command) {
        String lib=c.getApplicationInfo().nativeLibraryDir;
        ProcessBuilder p=new ProcessBuilder(lib+"/libproot.so","--link2symlink","-0","-r",file(c,"ubuntu").toString(),
                "-b","/dev","-b","/proc","-w","/root");
        if (interactive) Collections.addAll(p.command(), "-b", "/dev/null:/root/.hushlogin");
        Collections.addAll(p.command(), "/usr/bin/env", "-i", "HOME=/root",
                interactive ? "PATH=/usr/local/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
                            : "PATH=/usr/bin:/bin:/usr/sbin:/sbin");
        Collections.addAll(p.command(),command);
        p.environment().clear();
        p.environment().put("LD_LIBRARY_PATH",lib);
        p.environment().put("PROOT_LOADER",lib+"/libloader.so");
        p.environment().put("PROOT_TMP_DIR",c.getCacheDir().toString());
        return p;
    }

    static void manage(Context c,Action action,Set<String> selected) throws Exception {
        withAccess(() -> maintain(c, action, selected));
    }
    private static void maintain(Context c,Action action,Set<String> selected) throws Exception {
        File root=file(c,"ubuntu"), stage=file(c,"ubuntu.stage"), ready=file(c,"ubuntu.ready");
        Path lock=file(c,"ubuntu.busy.lock").toPath();
        try(FileChannel channel=FileChannel.open(lock,StandardOpenOption.CREATE,StandardOpenOption.WRITE)) {
            FileLock acquired;
            try { acquired=channel.tryLock(); }
            catch(OverlappingFileLockException busy) { throw new IOException(Strings.text(R.string.ubuntu_busy)); }
            if(acquired==null) throw new IOException(Strings.text(R.string.ubuntu_busy));
            try(FileLock guard=acquired) {
            if(action==Action.ENABLE) {
                if(!ready(c)) throw new IOException(Strings.text(R.string.repair));
                ExecutionSelection.UBUNTU.save(c.getFilesDir().toPath()); return;
            }
            Path trash=file(c,"ubuntu.trash").toPath();
            remove(trash);
            if(action==Action.UNINSTALL) {
                if (ExecutionSelection.current(c) == ExecutionSelection.UBUNTU)
                    ExecutionSelection.ANDROID.save(c.getFilesDir().toPath());
                Files.deleteIfExists(ready.toPath());
                if(root.exists()) Files.move(root.toPath(),trash,StandardCopyOption.ATOMIC_MOVE);
                remove(stage.toPath());
                Files.deleteIfExists(file(c,"ubuntu.gz").toPath());
                remove(trash);
                return;
            }
            if(action!=Action.INSTALL && !ready(c)) throw new IOException(Strings.text(R.string.repair));
            remove(stage.toPath());
            if(!root.exists()) {
                Files.createDirectory(stage.toPath());
                File archive=file(c,"ubuntu.gz");
                try(InputStream in=c.getAssets().open("ubuntu-base.tgz")) {
                    java.security.MessageDigest digest=java.security.MessageDigest.getInstance("SHA-256");
                    Files.copy(new java.security.DigestInputStream(in,digest),archive.toPath(),StandardCopyOption.REPLACE_EXISTING);
                    try(InputStream pin=c.getAssets().open("ubuntu-base.sha256")) {
                        String actual=String.format(java.util.Locale.ROOT,"%064x",new java.math.BigInteger(1,digest.digest()));
                        byte[] expected=new byte[64];
                        new DataInputStream(pin).readFully(expected);
                        if(pin.read()!=-1 || !actual.equals(new String(expected,java.nio.charset.StandardCharsets.US_ASCII)))
                            throw new IOException(Strings.text(R.string.checksum));
                    }
                    run(c,new ProcessBuilder("/system/bin/tar","-xzomf",archive.toString(),"-C",stage.toString()));
                    Files.write(stage.toPath().resolve("etc/hosts"),"127.0.0.1 localhost\n::1 localhost\n".getBytes());
                } catch(Exception failure) { remove(stage.toPath()); throw failure; }
                finally { Files.deleteIfExists(archive.toPath()); }
                Files.move(stage.toPath(),root.toPath(),StandardCopyOption.ATOMIC_MOVE);
            }
            if(action!=Action.REMOVE_EXTRAS) dns(c,root);
            String script="set -e; export LC_ALL=C; "+packageCommand(action,selected)
                    +"; audit=$(dpkg --audit); test -z \"$audit\"; node -v; bash --version";
            ProcessBuilder p=proot(c,false,"DEBIAN_FRONTEND=noninteractive","/bin/sh","-c",script);
            if(action!=Action.REMOVE_EXTRAS) {
                java.util.List<String> args=p.command();
                args.set(args.size()-1,"apt-get -o Acquire::Retries=2 -o APT::Update::Error-Mode=any update");
                run(c,p);
                args.set(args.size()-1,script);
            }
            Files.deleteIfExists(ready.toPath());
            run(c,p);
            if(!selected.isEmpty()) {
                Set<String> installed=installedPackages(c);
                for(String name:selected) if(installed.contains(name)!=(action==Action.EXTRAS))
                    throw new IOException(Strings.text(R.string.package_mismatch,name));
            }
            Path marker=Files.createTempFile(c.getFilesDir().toPath(),"ubuntu-ready",".tmp");
            try { Files.move(marker,ready.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING); }
            finally { Files.deleteIfExists(marker); }
            }
        }
    }
    static void show(Activity a) {
        a.startActivity(new Intent(a, UbuntuActivity.class));
    }
}

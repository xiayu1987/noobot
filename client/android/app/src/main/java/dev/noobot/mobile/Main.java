/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;
import androidx.activity.ComponentActivity;
import android.content.Intent;
import android.net.Uri;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import android.os.Bundle;
import android.webkit.*;
import java.io.*;
import java.util.zip.*;

public class Main extends ComponentActivity {
 static native int boot(String path);
 WebView web;
 private DownloadChannel downloads;
 private void disconnectDownloads(){if(downloads!=null){downloads.close();downloads=null;}}
 ValueCallback<Uri[]> selection;
 private static void cleanRuntimes(File dir){
  File[] files=dir.listFiles();
  if(files==null) return;
  for(File f:files) try {
   Path p=f.toPath();
   if(!Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)) continue;
   String name=f.getName();
   if(!name.matches("[.]runtime-(stage|trash)-[0-9a-f-]+") || new File(f,"workspace").exists()) continue;
   Files.walkFileTree(p,new SimpleFileVisitor<Path>(){
    public FileVisitResult visitFile(Path file,BasicFileAttributes a)throws IOException{
     Files.delete(file);return FileVisitResult.CONTINUE;
    }
    public FileVisitResult postVisitDirectory(Path d,IOException e)throws IOException{
     if(e!=null) throw e;
     Files.delete(d);return FileVisitResult.CONTINUE;
    }
   });
  }catch(IOException e){android.util.Log.w("NoobotLocal","cleanup deferred",e);}
 }
 static void launch(File dir,android.content.res.AssetManager assets,java.util.function.Consumer<String> publish)throws Exception{
   String version;
   try(BufferedReader in=new BufferedReader(new InputStreamReader(assets.open("runtime.zip.sha256")))){
    version=in.readLine();
    if(version==null || !version.matches("[0-9a-f]{64}")) throw new IOException("Invalid runtime digest");
   }
   cleanRuntimes(dir);
   File app=new File(dir,"app"), marker=new File(app,".installed-"+version);
   if(!marker.isFile()){
    File stage=Files.createTempDirectory(dir.toPath(),".runtime-stage-").toFile();
    java.security.MessageDigest digest=java.security.MessageDigest.getInstance("SHA-256");
    byte[] buffer=new byte[32768];
    try(java.security.DigestInputStream input=new java.security.DigestInputStream(
         new BufferedInputStream(assets.open("runtime.zip")),digest);
        ZipInputStream zip=new ZipInputStream(input)){
     ZipEntry entry;
     while((entry=zip.getNextEntry())!=null){
      File dest=new File(stage,entry.getName());
      if(!dest.getCanonicalPath().startsWith(stage.getCanonicalPath()+"/")) throw new IOException("invalid path");
      if(entry.isDirectory()){Files.createDirectories(dest.toPath());continue;}
      Files.createDirectories(dest.toPath().getParent());
      try(FileOutputStream out=new FileOutputStream(dest)){
       int count;
       while((count=zip.read(buffer))!=-1) out.write(buffer,0,count);
      }
     }
     while(input.read(buffer)!=-1) {}
    }
    if(!new java.math.BigInteger(version,16).equals(new java.math.BigInteger(1,digest.digest())))
     throw new IOException("Runtime digest mismatch");
    Files.createFile(stage.toPath().resolve(marker.getName()));
    Path backup=dir.toPath().resolve(".runtime-trash-"+java.util.UUID.randomUUID());
    boolean replacing=app.exists();
    if(replacing) Files.move(app.toPath(),backup);
    try { Files.move(stage.toPath(),app.toPath()); }
    catch(IOException e){if(replacing) Files.move(backup,app.toPath());throw e;}
    if(replacing) new Thread(()->cleanRuntimes(dir),"runtime-cleanup").start();
   }
   System.loadLibrary("bridge");
   android.os.ParcelFileDescriptor[] pipe=android.os.ParcelFileDescriptor.createPipe();
   java.util.concurrent.FutureTask<Boolean> result=new java.util.concurrent.FutureTask<>(()->{
     try(BufferedReader reader=new BufferedReader(new InputStreamReader(
         new android.os.ParcelFileDescriptor.AutoCloseInputStream(pipe[0]),java.nio.charset.StandardCharsets.UTF_8))){
      String frame;
      while((frame=reader.readLine())!=null){
       if(frame.isEmpty()) throw new IOException("Empty startup frame");
       publish.accept(frame);
       if(frame.startsWith(BuildConfig.STARTUP_PROGRESS) || BuildConfig.STARTUP_SETUP.equals(frame)) continue;
       pipe[1].close();
       return BuildConfig.STARTUP_READY.equals(frame);
      }
      throw new EOFException("Missing startup result");
     }catch(IOException failure){
      android.util.Log.e("NoobotLocal","Startup result",failure);
      publish.accept(BuildConfig.STARTUP_BACKEND);
      return false;
     }
   });
   int exitCode;
   try(android.os.ParcelFileDescriptor writer=pipe[1]){
    new Thread(result,"startup-result").start();
    android.system.Os.setenv(BuildConfig.STARTUP_PIPE,Integer.toString(writer.getFd()),true);
    exitCode=boot(new File(app,"start.cjs").toString());
   }
   if(!result.get()) throw new IOException("Node exit "+exitCode);
 }
 private String origin;
 private String draft;
 private boolean loaded;
 MainCompose.Controller compose;
 private void receive(Intent intent){
  if(!Intent.ACTION_SEND.equals(intent.getAction()) || !"text/plain".equals(intent.getType())) return;
  CharSequence text=intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
  if(text==null || text.length()==0) return;
  if(text.length()>65536 || draft!=null){
   android.widget.Toast.makeText(this,Strings.text(R.string.share_pending),android.widget.Toast.LENGTH_LONG).show();return;
  }
  draft=text.toString();
  if(loaded) insertDraft(0);
 }
 private void insertDraft(int attempt){
  WebView target=web;
  String pending=draft;
  if(pending==null || target==null || isDestroyed()) return;
  if(attempt>=40){
   if(draft==pending) draft=null;
   android.widget.Toast.makeText(this,Strings.text(R.string.share_retry),android.widget.Toast.LENGTH_LONG).show();return;
  }
  String js="(()=>{if(location.origin+location.pathname!=="+org.json.JSONObject.quote(origin)+")return false;"+
   "const el=document.querySelector('.chat-input textarea');if(!el||el.disabled||el.readOnly||!el.offsetWidth)return false;"+
   "el.value+=(el.value?'\\n':'')+"+org.json.JSONObject.quote(pending)+";"+
   "el.dispatchEvent(new Event('input',{bubbles:true}));return true})()";
  target.evaluateJavascript(js,result->{
   if(isDestroyed() || target!=web || draft!=pending) return;
   if("true".equals(result)) draft=null;
   else target.postDelayed(()->insertDraft(attempt+1),250);
  });
 }
 @Override protected void onNewIntent(Intent intent){
  super.onNewIntent(intent);
  startForegroundService(new Intent(this,RuntimeService.class));
  receive(intent);
 }
 private final android.os.Handler runtimeHandler=new android.os.Handler(android.os.Looper.getMainLooper());
 private boolean retrying, bound;
 private android.os.IBinder runtimeBinder;
 private String startupProblem, startupProgress;
 private String publishedPayload;
 private final Runnable runtimeMonitor=this::refreshRuntime;
 private final android.content.ServiceConnection runtimeConnection=new android.content.ServiceConnection(){
  public void onServiceConnected(android.content.ComponentName name,android.os.IBinder binder){
   runtimeBinder=binder;retrying=false;startupProblem=null;startupProgress=null;publishedPayload=null;
   android.os.Message request=android.os.Message.obtain();
   request.replyTo=new android.os.Messenger(new android.os.Handler(getMainLooper(),message->{
    if(!isDestroyed() && runtimeBinder==binder && !retrying){
     startupProblem=message.getData().getString(RuntimeService.STARTUP_PROBLEM);
     startupProgress=message.getData().getString(BuildConfig.STARTUP_PROGRESS);
     publishedPayload=message.getData().getString(BuildConfig.STARTUP_READY);
     refreshRuntime();
    }
    return true;
   }));
   try { new android.os.Messenger(binder).send(request); }
   catch(android.os.RemoteException failure){
    android.util.Log.e("NoobotLocal","Cannot subscribe to startup",failure);
    startupProblem=BuildConfig.STARTUP_BACKEND;
   }
   refreshRuntime();
  }
  public void onNullBinding(android.content.ComponentName name){retrying=false;compose.showFailure(BuildConfig.STARTUP_BACKEND);}
  public void onServiceDisconnected(android.content.ComponentName name){
   runtimeBinder=null;
   resetRuntime();
   if(retrying) reconnectRuntime();
   else compose.showFailure(BuildConfig.STARTUP_BACKEND);
  }
 };
 private void resetRuntime(){
  disconnectDownloads();
  WebView previous=web;web=null;compose.updateWeb(null);
  if(previous!=null) previous.destroy();
  loaded=false;origin=null;setupReady=null;compose.clearSetup();compose.updateProgress(null);
 }
 void retryStartup(boolean restore){
  if(retrying) return;
  if(restore){
   Path dir=getFilesDir().toPath();
   if(startupProblem==null || !startupProblem.startsWith(BuildConfig.RESTORE_PREFIX)) return;
   try {
    Path temporary=dir.resolve(BuildConfig.RESTORE_REQUEST+".tmp");
    Files.write(temporary,startupProblem.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    Files.move(temporary,dir.resolve(BuildConfig.RESTORE_REQUEST),StandardCopyOption.ATOMIC_MOVE);
   }
   catch(IOException error){android.util.Log.e("NoobotLocal","Cannot request restore",error);compose.showFailure(BuildConfig.STARTUP_BACKEND);return;}
  }
  retrying=true;resetRuntime();
  if(runtimeBinder==null){reconnectRuntime();return;}
  startForegroundService(new Intent(this,RuntimeService.class).setAction(RuntimeService.RETRY));
 }
 private String read(File file)throws IOException{
  return new String(Files.readAllBytes(file.toPath()),java.nio.charset.StandardCharsets.UTF_8);
 }
 private void refreshRuntime(){
  runtimeHandler.removeCallbacks(runtimeMonitor);
  if(isDestroyed() || runtimeBinder==null || retrying) return;
  File ready=new File(getFilesDir(),"ready");
  try {
   if(startupProblem!=null){
    resetRuntime();compose.showFailure(startupProblem);return;
   }
   if(web!=null) return;
   if(publishedPayload!=null){
    if(setupReady!=null && BuildConfig.STARTUP_SETUP.equals(publishedPayload)) return;
    show(read(ready));
   }
   if(startupProgress==null) return;
   org.json.JSONObject state=new org.json.JSONObject(startupProgress);
   if(web!=null){
    compose.updateDeferredCommits(state.getBoolean("configCommitDeferred"),
            state.getBoolean("runtimeParamsCommitDeferred"));
    int issues=state.getInt("issues");
    if(issues>0) android.widget.Toast.makeText(this,Strings.text(R.string.startup_issues,issues),android.widget.Toast.LENGTH_LONG).show();
    return;
   }
   long remaining=state.getLong("expiresAt")-System.currentTimeMillis();
   if(remaining<=0){compose.updateProgress(Strings.text(R.string.startup_idle));return;}
   runtimeHandler.postDelayed(runtimeMonitor,remaining);
   int label;
   switch(state.getString("phase")){
    case "config": label=R.string.startup_config;break;
    case "workspace": label=R.string.startup_workspace;break;
    case "recovery": label=R.string.startup_recovery;break;
    case "service": label=R.string.starting;break;
    default: throw new org.json.JSONException("Unknown startup phase");
   }
   String message=Strings.text(label);
   if(state.has("count")) message=Strings.text(R.string.startup_position,message,state.getInt("index"),state.getInt("count"));
   compose.updateProgress(message);
  }catch(IOException | org.json.JSONException | IllegalArgumentException exception){
   android.util.Log.e("NoobotLocal","Invalid runtime state",exception);
   if(web==null){
    if(publishedPayload==null) compose.updateProgress(Strings.text(R.string.startup_unavailable));
    else compose.showFailure(BuildConfig.STARTUP_BACKEND);
   }
  }
 }
 @Override protected void onResume(){
  super.onResume();
  if(web!=null) web.evaluateJavascript("window.dispatchEvent(new Event('noobot:resume'))",null);
  startForegroundService(new Intent(this,RuntimeService.class));
  runtimeHandler.post(runtimeMonitor);
 }
 @Override protected void onPause(){
  runtimeHandler.removeCallbacks(runtimeMonitor);
  super.onPause();
 }
 @Override protected void onSaveInstanceState(Bundle state){super.onSaveInstanceState(state);state.putString("draft",draft);}
 public void onCreate(Bundle b){
  super.onCreate(b);
  getWindow().setDecorFitsSystemWindows(false);
  if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
    !=android.content.pm.PackageManager.PERMISSION_GRANTED)
   requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},103);
  if(b!=null) draft=b.getString("draft");
  else if((getIntent().getFlags()&Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)==0) receive(getIntent());
  compose=MainCompose.install(this);
  connectRuntime();
 }
 private void reconnectRuntime(){
  if(bound) unbindService(runtimeConnection);
  connectRuntime();
 }
 private void connectRuntime(){
  Intent runtime=new Intent(this,RuntimeService.class);
  startForegroundService(runtime);
  bound=bindService(runtime,runtimeConnection,0);
  if(!bound){retrying=false;compose.showFailure(BuildConfig.STARTUP_BACKEND);}
 }
 void handleBack(){navigateBack();}
 private void navigateBack(){
  WebView target=web;
  if(target==null){moveTaskToBack(true);return;}
  target.evaluateJavascript("(()=>{const event=new CustomEvent('noobot:navigate-back',{cancelable:true,detail:{atRoot:false}});"+
   "if(!window.dispatchEvent(event))return true;if(event.detail.atRoot)return false;"+
   "if(!window.navigation)return null;if(!navigation.canGoBack)return false;history.back();return true})()",handled->{
   if(isDestroyed() || isFinishing() || target!=web || "true".equals(handled)) return;
   if(!"false".equals(handled) && target.canGoBack()) target.goBack();
   else moveTaskToBack(true);
  });
 }
 private String setupReady;
 void show(String url){
  String[] parts=url.split("\n",2);
  if(parts.length!=2 || !parts[0].matches("http://127[.]0[.]0[.]1:[0-9]+/")) throw new IllegalArgumentException();
  String base=parts[0];
  if(BuildConfig.STARTUP_SETUP.equals(publishedPayload)){
   if(!parts[1].startsWith("setup:")) throw new IllegalArgumentException();
   setupReady=url;
   compose.showSetup(base,parts[1].substring(6));
   return;
  }
  if(!BuildConfig.STARTUP_READY.equals(publishedPayload)) throw new IllegalArgumentException();
  origin=base;
  setupReady=null;
  compose.clearSetup();
  android.util.Log.i("NoobotWebView","show bootstrap for "+Uri.parse(base).getHost()+":"+Uri.parse(base).getPort());
  web=new WebView(this);
  web.getSettings().setJavaScriptEnabled(true);web.getSettings().setDomStorageEnabled(true);
  web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);
  web.setWebViewClient(new WebViewClient(){
   public void onPageStarted(WebView w,String s,android.graphics.Bitmap icon){
    if(w==Main.this.web) disconnectDownloads();
    if(w==Main.this.web) android.util.Log.d("NoobotWebView","page start "+Uri.parse(s).getPath());
   }
   public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return !r.getUrl().toString().startsWith(base);}
   public void onReceivedError(WebView w,WebResourceRequest r,WebResourceError e){
    if(w==Main.this.web) android.util.Log.e("NoobotWebView","load error main="+r.isForMainFrame()+" code="+e.getErrorCode()+" path="+r.getUrl().getPath());
   }
   public void onReceivedHttpError(WebView w,WebResourceRequest r,WebResourceResponse response){
    if(w==Main.this.web && response.getStatusCode()>=400)
     android.util.Log.e("NoobotWebView","HTTP "+response.getStatusCode()+" main="+r.isForMainFrame()+" path="+r.getUrl().getPath());
   }
   public void onPageFinished(WebView w,String s){
    if(w!=Main.this.web || isDestroyed()) return;
    android.util.Log.d("NoobotWebView","page finished "+Uri.parse(s).getPath());
    if(!base.equals(Uri.parse(s).buildUpon().clearQuery().fragment(null).build().toString())) return;
    if(downloads==null) downloads=new DownloadChannel(w,base);
    if(!loaded){loaded=true;insertDraft(0);}
   }
  });
  web.setWebChromeClient(new WebChromeClient(){
   public boolean onConsoleMessage(ConsoleMessage m){
    if(m.messageLevel()==ConsoleMessage.MessageLevel.ERROR)
     android.util.Log.e("NoobotWebView","JS error at "+Uri.parse(m.sourceId()).getPath()+":"+m.lineNumber());
    return true;
   }
   public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> cb,FileChooserParams params){
    if(selection!=null || w.getUrl()==null || !w.getUrl().startsWith(base)) return false;
    Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
    selection=cb;
    try{startActivityForResult(pick,101);}catch(android.content.ActivityNotFoundException e){selection=null;cb.onReceiveValue(null);}
    return true;
   }
  });
  web.loadDataWithBaseURL(base+"bootstrap",parts[1],"text/html","UTF-8",null);
  compose.updateWeb(web);
 }
 protected void onActivityResult(int request,int result,Intent data){
  super.onActivityResult(request,result,data);
  if(request!=101 || selection==null)return;
  ValueCallback<Uri[]> cb=selection;selection=null;
  java.util.ArrayList<Uri> uris=new java.util.ArrayList<>();
  if(result==RESULT_OK && data!=null){
   android.content.ClipData clip=data.getClipData();
   for(int i=0;i<(clip==null?1:clip.getItemCount());i++){
    Uri u=clip==null?data.getData():clip.getItemAt(i).getUri();
    if(u!=null && "content".equals(u.getScheme()) && checkUriPermission(u,android.os.Process.myPid(),android.os.Process.myUid(),Intent.FLAG_GRANT_READ_URI_PERMISSION)==android.content.pm.PackageManager.PERMISSION_GRANTED)uris.add(u);
   }
  }
  cb.onReceiveValue(uris.isEmpty()?null:uris.toArray(new Uri[0]));
 }
 protected void onDestroy(){
  if(bound) unbindService(runtimeConnection);
  disconnectDownloads();
  runtimeHandler.removeCallbacksAndMessages(null);
  if(selection!=null){selection.onReceiveValue(null);selection=null;}
  if(web!=null){WebView previous=web;web=null;if(compose!=null)compose.updateWeb(null);previous.destroy();}
  super.onDestroy();
 }
}

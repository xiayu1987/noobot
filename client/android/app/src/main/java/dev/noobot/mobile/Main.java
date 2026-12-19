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
 private String error;
 WebView web;
 private DownloadChannel downloads;
 private void disconnectDownloads(){if(downloads!=null){downloads.close();downloads=null;}}
 static boolean cleaning;
 ValueCallback<Uri[]> selection;
 private static void cleanRuntimes(File dir){
  File[] files=dir.listFiles();
  if(files==null) return;
  for(File f:files) try {
   Path p=f.toPath();
   if(!Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)) continue;
   String name=f.getName();
   if(name.matches("old-[0-9]{13}")){
    String[] markers=f.list((d,n)->n.matches("[.]installed-[0-9]{13}"));
    if(markers==null || markers.length!=1 || !new File(f,"start.cjs").isFile()
      || !new File(f,"links.json").isFile() || new File(f,"workspace").exists()) continue;
    p=Files.move(p,p.resolveSibling(".runtime-trash-"+name));
   }else if(!name.matches("[.]runtime-trash-old-[0-9]{13}")) continue;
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
 static void launch(File dir,android.content.res.AssetManager assets,long version){
  try {
   File app=new File(dir,"app"), marker=new File(app,".installed-"+version);
   if(!marker.exists()){
    File stage=Files.createTempDirectory(dir.toPath(),"stage").toFile();
    try(ZipInputStream zip=new ZipInputStream(new BufferedInputStream(assets.open("runtime.zip")))){
     ZipEntry entry;
     while((entry=zip.getNextEntry())!=null){
      File dest=new File(stage,entry.getName());
      if(!dest.getCanonicalPath().startsWith(stage.getCanonicalPath()+"/")) throw new IOException("invalid path");
      if(entry.isDirectory()){Files.createDirectories(dest.toPath());continue;}
      Files.createDirectories(dest.toPath().getParent());
      try(FileOutputStream out=new FileOutputStream(dest)){
       byte[] buffer=new byte[32768];
       int count;
       while((count=zip.read(buffer))!=-1) out.write(buffer,0,count);
      }
     }
    }
    Files.createFile(stage.toPath().resolve(marker.getName()));
    Path backup=new File(dir,"old-"+version).toPath();
    boolean replacing=app.exists();
    if(replacing) Files.move(app.toPath(),backup);
    try { Files.move(stage.toPath(),app.toPath()); }
    catch(IOException e){if(replacing) Files.move(backup,app.toPath());throw e;}
   }
   System.loadLibrary("bridge");
   throw new IOException("Node exit "+boot(new File(app,"start.cjs").toString()));
  } catch(Throwable t){
   try { Files.write(new File(dir,"failure").toPath(),t.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)); }
   catch(IOException failure){android.util.Log.e("NoobotLocal","failure persistence",failure);}
   android.util.Log.e("NoobotLocal","boot",t);
  }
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
 private final Runnable runtimeMonitor=new Runnable(){
  public void run(){
   if(isDestroyed()) return;
   try {
    File ready=new File(getFilesDir(),"ready");
    if(origin!=null && ready.isFile()){
     String value=new String(Files.readAllBytes(ready.toPath()),java.nio.charset.StandardCharsets.UTF_8);
     String nextOrigin=value.split("\n",2)[0];
     if(!nextOrigin.equals(origin) || (web==null && !value.equals(setupReady))){
      disconnectDownloads();
      WebView previous=web;web=null;compose.updateWeb(null);
      if(previous!=null) previous.destroy();
      loaded=false;error=null;show(value);
     }
    }else if(setupReady!=null && new File(getFilesDir(),"failure").isFile()){
     compose.showFailure();
    }
   }catch(IOException failure){android.util.Log.w("NoobotLocal","runtime reconnect pending",failure);}
   runtimeHandler.postDelayed(this,1000);
  }
 };
 @Override protected void onResume(){
  super.onResume();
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
  startForegroundService(new Intent(this,RuntimeService.class));
  if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
    !=android.content.pm.PackageManager.PERMISSION_GRANTED)
   requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},103);
  if(b!=null) draft=b.getString("draft");
  else if((getIntent().getFlags()&Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)==0) receive(getIntent());
  compose=MainCompose.install(this);
  File dir=getFilesDir(), ready=new File(dir,"ready"),failure=new File(dir,"failure");
  runtimeHandler.post(new Runnable(){int n; public void run(){
   if(isDestroyed()) return;
   try{
    if(ready.exists()){error=null;show(new String(Files.readAllBytes(ready.toPath()),"UTF-8"));return;}
    if(failure.exists() && error==null){
     error=Strings.text(R.string.startup_backend);
     compose.updateStartupError(error);
    }else if(error!=null && !failure.exists()){
     error=null;
     compose.updateStartupError(null);
    }
   }catch(Exception e){error=e.toString();}
   if(++n>900) compose.updateStartupError(error==null?Strings.text(R.string.startup_timeout):error);
   else runtimeHandler.postDelayed(this,100);
  }});
 }
 void handleBack(){navigateBack();}
 private void navigateBack(){
  WebView target=web;
  if(target==null){moveTaskToBack(true);return;}
  target.evaluateJavascript("(()=>{if(!window.navigation)return null;"+
   "if(!navigation.canGoBack)return false;history.back();return true})()",handled->{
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
  origin=base;
  if(parts[1].startsWith("setup:")){
   setupReady=url;
   compose.showSetup(base,parts[1].substring(6));
   return;
  }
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
    if(!cleaning) w.postDelayed(new Runnable(){int attempts;
     public void run(){
     if(w!=Main.this.web || isDestroyed() || cleaning || error!=null) return;
     w.evaluateJavascript("performance.getEntriesByType('resource').some(r=>r.responseStatus===200 && r.name.startsWith(location.origin+'/api/internal/sessions/'))",v->{
      if(w==Main.this.web && !isDestroyed() && !cleaning && error==null && "true".equals(v)){
       cleaning=true;File dir=getFilesDir();
       new Thread(()->cleanRuntimes(dir),"runtime-cleanup").start();
      }else if(w==Main.this.web && !isDestroyed() && ++attempts<30) w.postDelayed(this,1000);
     });
    }},1000);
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
  disconnectDownloads();
  runtimeHandler.removeCallbacksAndMessages(null);
  if(selection!=null){selection.onReceiveValue(null);selection=null;}
  if(web!=null){WebView previous=web;web=null;if(compose!=null)compose.updateWeb(null);previous.destroy();}
  super.onDestroy();
 }
}

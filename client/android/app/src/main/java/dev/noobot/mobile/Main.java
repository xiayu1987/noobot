package dev.noobot.mobile;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import android.os.Bundle;
import android.webkit.*;
import android.widget.TextView;
import java.io.*;
import java.util.zip.*;

public class Main extends Activity {
 static native int boot(String path);
 private String error;
 WebView web;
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
   // Never follow node_modules symlinks into the live installation.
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
 private void receive(Intent intent){
  if(!Intent.ACTION_SEND.equals(intent.getAction()) || !"text/plain".equals(intent.getType())) return;
  CharSequence text=intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
  if(text==null || text.length()==0) return;
  if(text.length()>65536 || draft!=null){
   android.widget.Toast.makeText(this,"分享内容过长或仍有分享待处理",android.widget.Toast.LENGTH_LONG).show();return;
  }
  draft=text.toString();
  if(loaded) insertDraft(0);
 }
 private void insertDraft(int attempt){
  if(draft==null || isDestroyed()) return;
  if(attempt>=40){
   draft=null;
   android.widget.Toast.makeText(this,"请打开聊天输入框后重新分享",android.widget.Toast.LENGTH_LONG).show();return;
  }
  String js="(()=>{if(location.origin+location.pathname!=="+org.json.JSONObject.quote(origin)+")return false;"+
   "const el=document.querySelector('.chat-input textarea');if(!el||el.disabled||el.readOnly||!el.offsetWidth)return false;"+
   "el.value+=(el.value?'\\n':'')+"+org.json.JSONObject.quote(draft)+";"+
   "el.dispatchEvent(new Event('input',{bubbles:true}));return true})()";
  web.evaluateJavascript(js,result->{
   if("true".equals(result)) draft=null;
   else if(!isDestroyed()) web.postDelayed(()->insertDraft(attempt+1),250);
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
    if(web!=null && ready.isFile()){
     String value=new String(Files.readAllBytes(ready.toPath()),java.nio.charset.StandardCharsets.UTF_8);
     String nextOrigin=value.split("\n",2)[0];
     if(!nextOrigin.equals(origin)){
      web.destroy();loaded=false;error=null;show(value);
     }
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
  startForegroundService(new Intent(this,RuntimeService.class));
  if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
    !=android.content.pm.PackageManager.PERMISSION_GRANTED)
   requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},103);
  if(b!=null) draft=b.getString("draft");
  else if((getIntent().getFlags()&Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)==0) receive(getIntent());
  if(android.os.Build.VERSION.SDK_INT>=33){
   getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::navigateBack);
  }
  TextView info=new TextView(this); info.setGravity(17);info.setText("Noobot · 正在启动本地服务…"); setContentView(info);
  File dir=getFilesDir(), ready=new File(dir,"ready"),failure=new File(dir,"failure");
  info.post(new Runnable(){int n; public void run(){
   if(isDestroyed()) return;
   try{
    if(error==null && ready.exists()){show(new String(Files.readAllBytes(ready.toPath()),"UTF-8"));return;}
    if(failure.exists()) error="后端初始化失败";
   }catch(Exception e){error=e.toString();}
   if(error!=null || ++n>900) info.setText("Noobot · "+(error==null?"启动超时":error));
   else info.postDelayed(this,100);
  }});
 }
 @Override public void onBackPressed(){navigateBack();}
 @Override public boolean onCreateOptionsMenu(android.view.Menu menu){
  menu.add("执行环境").setOnMenuItemClickListener(item->{selectExecutionEnvironment();return true;});
  return true;
 }
 private void selectExecutionEnvironment(){
  android.content.SharedPreferences preferences=getSharedPreferences("execution",MODE_PRIVATE);
  int selected="termux".equals(preferences.getString("provider","android"))?1:0;
  new android.app.AlertDialog.Builder(this).setTitle("执行环境")
   .setSingleChoiceItems(new String[]{"Android 内置环境","Termux 开发环境"},selected,(dialog,choice)->{
    dialog.dismiss();
    if(choice==0){preferences.edit().putString("provider","android").apply();return;}
    new android.app.AlertDialog.Builder(this).setTitle("启用 Termux")
     .setMessage("授权的脚本将使用 Termux 的应用权限，可访问其中的文件和网络资源。请在 Termux 中开启 allow-external-apps 并安装 Node.js 和 Bash。切换将在下一次工具构建时生效，运行中的任务保持原环境。")
     .setNegativeButton("取消",null).setPositiveButton("启用",(confirmation,button)->{
      try{getPackageManager().getPackageInfo("com.termux",0);}
      catch(android.content.pm.PackageManager.NameNotFoundException missing){
       android.widget.Toast.makeText(this,"请先安装 Termux",android.widget.Toast.LENGTH_LONG).show();return;
      }
      preferences.edit().putString("provider","termux").apply();
      if(checkSelfPermission(ExecutionBridge.PERMISSION)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
       requestPermissions(new String[]{ExecutionBridge.PERMISSION},102);
     }).show();
   }).setNegativeButton("关闭",null).show();
 }
 private void navigateBack(){
  if(web==null){moveTaskToBack(true);return;}
  // Chromium's native back can skip pushState entries without user activation.
  web.evaluateJavascript("(()=>{if(!window.navigation)return null;"+
   "if(!navigation.canGoBack)return false;history.back();return true})()",handled->{
   if(isDestroyed() || isFinishing() || "true".equals(handled)) return;
   if(!"false".equals(handled) && web.canGoBack()) web.goBack();
   else moveTaskToBack(true);
  });
 }
 void show(String url){
  String[] parts=url.split("\n",2);
  if(parts.length!=2 || !parts[0].matches("http://127[.]0[.]0[.]1:[0-9]+/")) throw new IllegalArgumentException();
  String base=parts[0];
  origin=base;
  web=new WebView(this);
  android.widget.FrameLayout host=new android.widget.FrameLayout(this);
  host.addView(web);
  host.setOnApplyWindowInsetsListener((view,insets)->{
   android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()
    |android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
   view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
   return android.view.WindowInsets.CONSUMED;
  });
  getWindow().setDecorFitsSystemWindows(false);
  setContentView(host);
  web.getSettings().setJavaScriptEnabled(true);web.getSettings().setDomStorageEnabled(true);
  web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);
  web.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return !r.getUrl().toString().startsWith(base);}
   public void onPageFinished(WebView w,String s){
    if(!base.equals(Uri.parse(s).buildUpon().clearQuery().fragment(null).build().toString())) return;
    if(!loaded){loaded=true;insertDraft(0);}
    if(!cleaning) w.postDelayed(new Runnable(){int attempts;
     public void run(){
     if(isDestroyed() || cleaning || error!=null) return;
     w.evaluateJavascript("performance.getEntriesByType('resource').some(r=>r.responseStatus===200 && r.name.startsWith(location.origin+'/api/internal/sessions/'))",v->{
      if(!cleaning && error==null && "true".equals(v)){
       cleaning=true;File dir=getFilesDir();
       new Thread(()->cleanRuntimes(dir),"runtime-cleanup").start();
      }else if(++attempts<30) w.postDelayed(this,1000);
     });
    }},1000);
   }
  });
  web.setWebChromeClient(new WebChromeClient(){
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
 protected void onDestroy(){if(selection!=null)selection.onReceiveValue(null);if(web!=null)web.destroy();super.onDestroy();}
}

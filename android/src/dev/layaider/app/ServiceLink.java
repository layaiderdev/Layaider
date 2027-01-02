package dev.layaider.app;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.*;

/** Narrow loopback client for the signed UI. Never a general URL or credential proxy. */
final class ServiceLink {
    private final boolean copy;
    private final String host, boot, repo;

    ServiceLink(JSONObject a) throws Exception {
        int port=a.getInt("port");
        if(port<1||port>65535) throw new IOException("Invalid server port.");
        host="http://127.0.0.1:"+port;
        boot=a.optString("boot","");
        copy=a.optBoolean("scoped",false);
        repo=a.optString("active","");
    }

    private static final Set<String> READ = new HashSet<>(Arrays.asList(
        "maintenance","ping","status","repos","files/list","files/read","git/log","git/changes","git/diff",
        "sync/status","sync/branches","sync/incoming","sync/outgoing","update/status","themes","themes/read"));
    private static final Set<String> WRITE = new HashSet<>(Arrays.asList(
        "termux-setup","maintenance","update/check","attention","git/workbench","git/history-action","git/ignored-review","git/hunks","git/stage-reviewed","git/file-decision","sync/merge-profiles","sync/abort","sync/continue","repo","repo/init","repo/lifecycle","files/save","git/stage","git/unstage","git/commit","git/integrity","sync/preview","sync/apply",
        "sync/fetch","sync/create","sync/switch","sync/connection-list","sync/targets-all","sync/verify-profile","sync/assign-profile","sync/prefer-connection","sync/github-clone","sync/github-setup","sync/github-create","sync/disconnect",
        "sync/identity","sync/target-test","sync/target-save","themes","aider/input","aider/interrupt","aider/exit","update/preview","update/apply"));

    static String encode(String v) throws IOException {return URLEncoder.encode(v,"UTF-8").replace("+","%20");}
    JSONObject api(String path,JSONObject body) throws Exception {
        String name=path.split("\\?",2)[0];
        if(!(body==null?READ:WRITE).contains(name)) throw new IOException("Unsupported service operation.");
        JSONObject result=call(path,body,6*1024*1024);
        if(name.equals("sync/connection-list")){
            JSONArray connections=result.getJSONArray("connections"),safe=new JSONArray();
            for(int i=0;i<connections.length();i++){
                JSONObject entry=connections.getJSONObject(i),item=new JSONObject();
                for(String key:Arrays.asList("id","label","hasToken","username","host","method","name","email","githubId","revision"))
                    if(entry.has(key))item.put(key,entry.get(key));
                safe.put(item);
            }
            result.put("connections",safe);
        }
        return result;
    }
    JSONObject copy(String expected,JSONObject body) throws Exception {
        if(repo.isEmpty()||!repo.equals(expected)||!boot.matches("[0-9]+"))
            throw new IOException("Select the intended server repository first.");
        // Base64 transfer JSON, decoded files and the reviewed phone snapshot coexist.
        Runtime runtime=Runtime.getRuntime();
        long available=runtime.maxMemory()-(runtime.totalMemory()-runtime.freeMemory());
        int limit=(int)Math.min(36*1024*1024L,Math.max(0,available-12*1024*1024L)/5);
        if(body!=null){
            JSONObject files=body.getJSONObject("files");
            long bytes=0;
            for(Iterator<String> keys=files.keys();keys.hasNext();)bytes+=files.getString(keys.next()).length();
            if(bytes>limit)throw new IOException("Select fewer files for this transfer.");
        }
        return call(body==null?"workcopy?repo="+encode(repo):"workcopy",body,limit);
    }
    private JSONObject call(String path,JSONObject body,int limit) throws Exception {
        if(path.contains("#")||path.contains("\\")||path.indexOf('\r')>=0||path.indexOf('\n')>=0)
            throw new IOException("Invalid service request.");
        boolean ping=path.equals("ping");
        boolean scoped=!ping && !path.equals("repos") && !path.equals("status") && !path.equals("update/status");
        if((scoped||body!=null)&&!boot.matches("[0-9]+")) throw new IOException("Reconnect to the updated Layaider service.");
        HttpURLConnection c=(HttpURLConnection)new URL(host+"/api/"+path).openConnection();
        try {
            c.setConnectTimeout(1800); c.setReadTimeout(ping?2500:body==null?18000:90000);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestProperty("Accept","application/json");
            c.setRequestProperty("Origin",host);
            if(path.equals("termux-setup"))c.setRequestProperty("X-Layaider-Termux","1");
            if(copy)c.setRequestProperty("X-Layaider-Copy","1");
            if(copy||scoped||body!=null) {
                c.setRequestProperty("X-Layaider-Boot",boot);
                c.setRequestProperty("X-Layaider-Repo",encode(repo));
            }
            if(body!=null) {
                c.setRequestMethod("POST");c.setDoOutput(true);
                c.setRequestProperty("Content-Type","application/json");
                byte[] data=body.toString().getBytes(StandardCharsets.UTF_8);
                c.setFixedLengthStreamingMode(data.length);
                try(OutputStream out=c.getOutputStream()){out.write(data);}
            }
            int code=c.getResponseCode();
            if(code>=300&&code<400) throw new IOException("Service redirect rejected.");
            if(c.getContentType()==null||!c.getContentType().toLowerCase(Locale.ROOT).startsWith("application/json"))
                throw new IOException("Expected a Layaider service at this port.");
            try(InputStream in=code>=400?c.getErrorStream():c.getInputStream()){
                if(in==null) throw new IOException("No response from the Layaider service.");
                int expected=c.getContentLength();
                if(expected>limit)throw new IOException("Response too large for this device. Try a smaller project.");
                JSONObject result=new JSONObject(readText(in,limit,Math.max(0,expected)));
                if(code>=400||!result.optBoolean("ok",true)) {
                    String msg=result.optString("reason",result.optString("output",result.optString("error","Request refused.")));
                    throw new IOException(msg.substring(0,Math.min(msg.length(),1200)));
                }
                return result;
            }
        } finally {c.disconnect();}
    }
    static String readText(InputStream in,int limit) throws IOException {
        if(in==null) throw new IOException("No data returned.");
        return readText(in,limit,0);
    }
    private static String readText(InputStream in,int limit,int expected) throws IOException {
        ByteArrayOutputStream data=new ByteArrayOutputStream(expected);
        byte[] buf=new byte[16384];
        for(int n;(n=in.read(buf))!=-1;){
            if(n>limit-data.size()) throw new IOException("Result too large for this operation.");
            data.write(buf,0,n);
        }
        return data.toString("UTF-8");
    }
}

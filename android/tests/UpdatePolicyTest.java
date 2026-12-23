package dev.layaider.app;
import java.io.IOException;
import java.net.URL;

public final class UpdatePolicyTest {
    interface Attempt { void run() throws IOException; }
    static int total;
    static void check(boolean result) { if (!result) throw new AssertionError("check " + total); total++; }
    static void reject(Attempt task) {
        try { task.run(); throw new AssertionError("unsafe input accepted at check " + total); }
        catch (IOException ok) { total++; }
    }
    public static void main(String[] args) throws Exception {
        String old = "2026.12.23.2", v = "2026.12.23.10", repo = "layaiderdev/Layaider";
        int code = UpdatePolicy.code(v);
        check(code == 261223010);
        check(UpdatePolicy.code("2028.02.29.1") > code);
        check(UpdatePolicy.code("2027.01.01.1") > UpdatePolicy.code("2026.12.31.999"));
        for (String bad : new String[]{null,"","2026.12.23.0","2026.12.23.01","2026.12.23.1000","2026.12.23.1-rc",
                "2026.02.29.2","2027.00.01.1","2026.12.32.1","2100.12.23.1"}) reject(() -> UpdatePolicy.code(bad));
        check(UpdatePolicy.candidate("v"+v,false,false,old).equals(v));
        check(UpdatePolicy.candidate("v"+v,false,false,v)==null);
        check(UpdatePolicy.candidate("v"+old,false,false,v)==null);
        reject(() -> UpdatePolicy.candidate("v"+v,true,false,old));
        reject(() -> UpdatePolicy.candidate("v"+v,false,true,old));
        reject(() -> UpdatePolicy.candidate(v,false,false,old));
        reject(() -> UpdatePolicy.repository("owner/../elsewhere"));
        UpdatePolicy.trusted(new URL("https://api.github.com/repos/"+repo+"/releases/latest"),true);
        UpdatePolicy.trusted(new URL("https://release-assets.githubusercontent.com/download?expires=1"),false);
        for (String s : new String[]{"http://github.com/a","https://github.com:8080/a","https://evil.github.com/a",
                "https://github.com.example.org/a","https://user@github.com/file","https://api.github.com/a"})
            reject(() -> UpdatePolicy.trusted(new URL(s),false));
        String url=UpdatePolicy.download(repo,v);
        String hash=String.join("", java.util.Collections.nCopies(64, "a"));
        UpdatePolicy.Asset asset=new UpdatePolicy.Asset(repo,v,url,"uploaded","sha256:"+hash,134);
        reject(() -> new UpdatePolicy.Asset(repo,v,url+"?x","uploaded","sha256:"+hash,134));
        reject(() -> new UpdatePolicy.Asset(repo,v,url,"new","sha256:"+hash,134));
        reject(() -> new UpdatePolicy.Asset(repo,v,url,"uploaded",null,134));
        reject(() -> new UpdatePolicy.Asset(repo,v,url,"uploaded","sha256:"+hash,UpdatePolicy.MAX_APK+1));
        asset.checkBytes(134,hash);
        reject(() -> asset.checkBytes(135,hash));
        reject(() -> asset.checkBytes(134,hash.toUpperCase().replace('A','b')));
        String pkg=UpdatePolicy.PACKAGE;
        asset.verify(pkg,v,old,code,code-8,true,false,28,36);
        reject(() -> asset.verify("another.pkg",v,old,code,code-8,true,false,28,36));
        reject(() -> asset.verify(pkg,old,old,code,code-8,true,false,28,36));
        reject(() -> asset.verify(pkg,v,old,code,code-8,false,false,28,36));
        reject(() -> asset.verify(pkg,v,old,code,code-8,true,true,28,36));
        reject(() -> asset.verify(pkg,v,old,code,code,true,false,28,36));
        reject(() -> asset.verify(pkg,v,old,code+1,code-8,true,false,28,36));
        reject(() -> asset.verify(pkg,v,old,code,code-8,true,false,37,36));
        if(args.length == 2) check(UpdatePolicy.code(args[0])==Integer.parseInt(args[1]));
        System.out.println(total+" update rule checks passed");
    }
}

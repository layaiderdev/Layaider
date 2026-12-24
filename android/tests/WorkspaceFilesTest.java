package dev.layaider.app;

import java.io.*;
import java.util.*;
import java.util.zip.*;

public final class WorkspaceFilesTest {
    private static int checks;
    private static void check(boolean expected) {
        if (!expected) throw new AssertionError("Workspace check " + checks);
        checks++;
    }
    private interface Action { void run() throws IOException; }
    private static void reject(Action task) {
        try { task.run(); throw new AssertionError("Expected rejection at " + checks); }
        catch (IOException expected) { checks++; }
    }
    private static ByteArrayInputStream zip(String... names) throws IOException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(result)) {
            for (String name : names) {
                z.putNextEntry(new ZipEntry(name));
                z.write(65);
                z.closeEntry();
            }
        }
        return new ByteArrayInputStream(result.toByteArray());
    }
    public static void main(String[] args) throws Exception {
        for(String name:new String[]{"", "../outside", "/path", "C:/project", "a//b", "x/./b", ".git/config",
                "src/.GiT/HEAD", "nul\0name", "leading/ space", "src/a\\b","x\ny","folder."})
            reject(()->WorkspaceFiles.validate(name));
        for(String name:new String[]{"folder/sub",".hidden","../untouched","..","."})
            reject(()->WorkspaceFiles.projectName(name));
        for(String name:new String[]{".env","test/.env.local","keys/api.jks","keys/id_rsa","settings.p12",
                "a/keystore.properties","android/LAYAIDER_KEYSTORE_PASSWORD.txt",".ssh/config","config.json","credentials.json"})
            check(WorkspaceFiles.privatePath(name));
        check(!WorkspaceFiles.privatePath("android/src/dev/layaider/app/MainActivity.java"));
        check(!WorkspaceFiles.privatePath(".github/workflows/mobile.yml"));
        Map<String,byte[]> rules=new HashMap<>();
        rules.put(".gitignore",("*.log\r\n!keep.log\n/cache/\nbuild/**/tmp?.[ch]\nignored/\n!ignored/file\n"
                +"\\#note\nfile[[:xdigit:]]\n").getBytes("UTF-8"));
        rules.put("src/.gitignore","!important.log\n/generated/\n".getBytes("UTF-8"));
        PhoneIgnore ignore=new PhoneIgnore(rules);
        Set<String> tracked=Collections.singleton("old.log");
        for(String path:new String[]{"a/b.log","cache/test","build/tmp1.c","build/sub/tmp9.h","ignored/file",
                "src/generated/file","#note","fileF",".env","src/.env.local"})
            check(!ignore.reason(path,tracked).isEmpty());
        for(String path:new String[]{"other/cache/test","keep.log","src/important.log","src/sub/generated/a","fileG","old.log","clean.txt"})
            check(ignore.reason(path,tracked).isEmpty());
        Map<String,byte[]> first=WorkspaceFiles.unzip(zip("repo/a.txt","repo/src/b.txt","repo/.git/config","repo/.github/test.yml"));
        check(first.size()==3 && WorkspaceFiles.wrapper(first).equals("repo/"));
        Map<String,byte[]> original=WorkspaceFiles.strip(first,"repo/");
        check(original.size()==3 && original.containsKey(".github/test.yml"));
        reject(()->WorkspaceFiles.strip(first,"other/"));
        check(WorkspaceFiles.wrapper(WorkspaceFiles.unzip(zip("a/b","src/name"))).isEmpty());
        reject(()->WorkspaceFiles.unzip(zip("../malicious")));
        reject(()->WorkspaceFiles.unzip(zip("project/a","project/A")));
        reject(()->WorkspaceFiles.unzip(zip("project/a","project/A/b")));
        reject(()->WorkspaceFiles.unzip(zip(".git/credentials")));
        reject(()->WorkspaceFiles.unzip(new ByteArrayInputStream(new byte[]{1,2,3})));
        Map<String,byte[]> contents=new TreeMap<>(original);
        contents.put("image.bin",new byte[]{0,7,(byte)244});
        contents.put("a.txt",new byte[]{66});
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        WorkspaceFiles.export("demo",contents,bytes);
        Map<String,byte[]> copy=WorkspaceFiles.strip(WorkspaceFiles.unzip(new ByteArrayInputStream(bytes.toByteArray())),"demo/");
        check(WorkspaceFiles.equal(copy,contents));
        check(WorkspaceFiles.overlay(original,copy).size()==2);
        check(WorkspaceFiles.overlay(copy,original).size()==1);
        check(WorkspaceFiles.overlay(copy,copy).isEmpty());
        reject(()->WorkspaceFiles.text(contents.get("image.bin")));
        reject(()->WorkspaceFiles.text(new byte[]{(byte)0xc3}));
        check(WorkspaceFiles.text(new byte[]{65}).equals("A"));
        reject(()->WorkspaceFiles.validateAll(Collections.singletonMap("big",new byte[WorkspaceFiles.FILE+1])));
        Map<String,byte[]> many=new HashMap<>();
        for(int i=0;i<2001;i++)many.put("file"+i,new byte[0]);
        reject(()->WorkspaceFiles.validateAll(many));
        System.out.println(checks+" workspace checks passed");
    }
}

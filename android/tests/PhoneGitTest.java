package dev.layaider.app;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.stream.Stream;

/** Runs on the release runner's JVM. All Git commands stay in a temporary test directory. */
public final class PhoneGitTest {
    private static final String AUTHOR="Mobile Test", EMAIL="mobile@example.invalid";
    private static int checks;

    private interface Action { void run() throws Exception; }
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("Phone Git check "+checks);
        checks++;
    }
    private static void reject(Action action) throws Exception {
        try { action.run(); }
        catch (IOException expected) { checks++; return; }
        throw new AssertionError("Expected rejection at "+checks);
    }
    private static byte[] utf8(String value) { return value.getBytes(StandardCharsets.UTF_8); }

    private static String git(Path directory,String... args) throws Exception {
        List<String> command=new ArrayList<>();
        command.add("git");
        Collections.addAll(command,args);
        ProcessBuilder pb=new ProcessBuilder(command).directory(directory.toFile()).redirectErrorStream(true);
        pb.environment().put("GIT_CONFIG_NOSYSTEM","1");
        pb.environment().put("GIT_CONFIG_GLOBAL",directory.resolve("no-global-config").toString());
        pb.environment().put("GIT_TERMINAL_PROMPT","0");
        for(String key:new String[]{"GIT_DIR","GIT_WORK_TREE","GIT_INDEX_FILE","GIT_OBJECT_DIRECTORY"})
            pb.environment().remove(key);
        Process proc=pb.start();
        ByteArrayOutputStream log=new ByteArrayOutputStream();
        byte[] buffer=new byte[4096];
        try(InputStream input=proc.getInputStream()) {
            for(int n;(n=input.read(buffer))!=-1;) log.write(buffer,0,n);
        }
        String output=log.toString("UTF-8").trim();
        if (proc.waitFor()!=0) throw new AssertionError(command+" failed: "+output);
        checks++;
        return output;
    }

    private static void run(Path work) throws Exception {
        {
        PhoneGit test=new PhoneGit(work.resolve("recover.git").toFile());
        Map<String,byte[]> root=new TreeMap<>();
        root.put("one",utf8("base"));
        String parent=test.commit(root,"Start",AUTHOR,EMAIL,"");
        test.createBranch("remote",parent);
        root.put("local",utf8("edit"));
        String mine=test.commit(root,"Local edit",AUTHOR,EMAIL,parent);
        Map<String,byte[]> edits=new TreeMap<>(root);
        edits.put("draft",utf8("WIP"));
        test.stash("safety",edits,AUTHOR,EMAIL,mine);
        test.switchBranch("remote",mine);
        Map<String,byte[]> other=test.tree("HEAD");
        other.put("laptop",utf8("upstream"));
        String upstream=test.commit(other,"Upstream",AUTHOR,EMAIL,parent);
        test.switchBranch("main",upstream);
        String replay=test.rebasePreview(upstream,mine,"Another committer","c@example.org");
        check(test.head().equals(mine));
        test.moveReviewed(mine,replay,"main");
        Map<String,byte[]> restored=test.restoreEdits("safety");
        check(restored.keySet().containsAll(Arrays.asList("local","laptop","draft","one")));
        check(PhoneGit.replay(root,edits,test.tree("HEAD")).keySet().equals(restored.keySet()));
        check(test.history(1).get(0)[2].contains(AUTHOR));
        check(test.counts(upstream)[0]==1&&test.counts(upstream)[1]==0);
        reject(()->test.moveReviewed(mine,replay,"main"));
        other.put("draft",utf8("collision"));
        reject(()->PhoneGit.replay(root,edits,other));
        git(work.resolve("recover.git"),"fsck","--full");
        }
        Path bare=work.resolve("phone.git");
        PhoneGit g=new PhoneGit(bare.toFile());
        check("main".equals(g.branch()) && g.head().isEmpty());
        check(g.branches().isEmpty() && g.tree("HEAD").isEmpty() && g.history(10).isEmpty());
        reject(()->g.createBranch("test",""));
        reject(g::bundle);
        reject(()->g.tree("../HEAD"));
        for(String bad:new String[]{"../outside",".git/config","path/.Git/file","token.p12",".env","config.json","dir//x"}) {
            Map<String,byte[]> unsafe=Collections.singletonMap(bad,utf8("test"));
            reject(()->g.commit(unsafe,"initial",AUTHOR,EMAIL,""));
        }
        check(g.head().isEmpty());
        Map<String,byte[]> files=new TreeMap<>();
        files.put("README.md",utf8("Source\n"));
        files.put("docs/chapter 1.md",utf8("Hi\n"));
        files.put("docs.md",utf8("Intro"));
        files.put("docs0",new byte[0]);
        files.put(".github/workflows/sample.yml",utf8("name: test\n"));
        files.put("src/Éditeur.java",utf8("// ß"));
        byte[] binary=new byte[70000];
        new Random(7).nextBytes(binary);
        files.put("img/asset.bin",binary);
        reject(()->g.commit(files,"invalid","A\nauthor Smith",EMAIL,""));
        reject(()->g.commit(files,"invalid",AUTHOR,"invalid",""));
        reject(()->g.commit(files,"  ",AUTHOR,EMAIL,""));
        String first=g.commit(files,"First commit\n\nText",AUTHOR,EMAIL,"");
        check(first.matches("[0-9a-f]{40}") && g.resolve("main").equals(first));
        check(WorkspaceFiles.equal(files,g.tree("HEAD")));
        check(WorkspaceFiles.equal(files,new PhoneGit(bare.toFile()).tree(first)));
        check(g.history(10).get(0)[1].equals("First commit"));
        check(g.history(10).get(0)[2].equals(AUTHOR+" <"+EMAIL+">"));
        reject(()->g.commit(files,"No changes",AUTHOR,EMAIL,first));
        reject(()->g.commit(files,"Stale",AUTHOR,EMAIL,""));
        reject(()->g.switchBranch("missing",first));
        for(String bad:new String[]{"feature/.hidden","../bad","x..y","folder/","a.lock","bad\nref","main","MAIN","main/x","HEAD","-name",first})
            reject(()->g.createBranch(bad,first));
        g.createBranch("work/topic",first);
        reject(()->g.createBranch("work",first));
        check(g.branches().equals(Arrays.asList("main","work/topic")));
        g.switchBranch("work/topic",first);
        check(g.branch().equals("work/topic"));
        Map<String,byte[]> side=new TreeMap<>(files);
        side.put("src/mobile.txt",utf8("added"));
        side.remove("docs0");
        String second=g.commit(side,"Topic branch",AUTHOR,EMAIL,first);
        g.branchAt("saved",first,second);
        check(g.resolve("saved").equals(first)&&g.head().equals(second));
        reject(()->g.branchAt("saved",second,second));
        reject(()->g.branchAt("stale",second,first));
        reject(()->g.switchBranch("main",first));
        g.switchBranch("main",second);
        check(g.head().equals(first));
        check(WorkspaceFiles.equal(g.mergePreview("work/topic"),side));
        Map<String,byte[]> main=new TreeMap<>(files);
        main.put("README.md",utf8("Changed"));
        String third=g.commit(main,"Update readme",AUTHOR,EMAIL,first);
        Map<String,byte[]> both=new TreeMap<>(side);
        both.put("README.md",utf8("Changed"));
        check(WorkspaceFiles.equal(both,g.mergePreview("work/topic")));
        String merged=g.merge(second,"Merge branch",AUTHOR,EMAIL,third);
        check(WorkspaceFiles.equal(both,g.tree(merged)));
        check(g.history(20).size()==4 && g.history(2).size()==2);
        check(g.history(20).get(0)[0].equals(merged));
        check(g.merge("work/topic","Already merged",AUTHOR,EMAIL,merged).equals(merged));
        g.switchBranch("work/topic",merged);
        check(g.merge("main","Fast forward",AUTHOR,EMAIL,second).equals(merged));
        g.switchBranch("main",merged);

        String label="Unfinished notes";
        Map<String,byte[]> dirty=new TreeMap<>(both);
        dirty.put("local.txt",utf8("draft"));
        g.stash(label,dirty,AUTHOR,EMAIL,merged);
        check(g.head().equals(merged));
        check(g.stashes().equals(Collections.singletonList(label)));
        check(WorkspaceFiles.equal(g.stashTree(label),dirty));
        reject(()->g.stash(label,dirty,AUTHOR,EMAIL,merged));
        reject(()->g.dropStash(label,first));
        g.createBranch("conflict",merged);
        g.switchBranch("conflict",merged);
        dirty.put("README.md",utf8("theirs"));
        String other=g.commit(dirty,"Other edit",AUTHOR,EMAIL,merged);
        g.switchBranch("main",other);
        both.put("README.md",utf8("ours"));
        String last=g.commit(both,"Local change",AUTHOR,EMAIL,merged);
        reject(()->g.mergePreview("conflict"));
        reject(()->g.merge("conflict","Conflict",AUTHOR,EMAIL,last));
        check(g.head().equals(last));

        git(bare,"fsck","--strict","--full");
        check(git(bare,"rev-parse","HEAD").equals(last));
        check(git(bare,"rev-parse","HEAD~1^2").equals(second));
        check(git(bare,"merge-base","main","conflict").equals(merged));
        git(work,"clone","--quiet","--no-local",bare.toString(),"live");
        check(Arrays.equals(binary,Files.readAllBytes(work.resolve("live/img/asset.bin"))));
        check(Arrays.equals(utf8("ours"),Files.readAllBytes(work.resolve("live/README.md"))));
        check(!Files.exists(work.resolve("live/docs0")));
        check(git(work.resolve("live"),"status","--porcelain").isEmpty());
        Path bundle=work.resolve("backup.bundle");
        Files.write(bundle,g.bundle());
        git(bare,"bundle","verify",bundle.toString());
        String refs=git(work,"bundle","list-heads",bundle.toString());
        check(refs.contains("refs/layaider/stashes/") && refs.contains("refs/heads/conflict"));
        git(work,"clone","--quiet",bundle.toString(),"restore");
        Path restored=work.resolve("restore");
        git(restored,"fsck","--full","--strict");
        check(git(restored,"rev-parse","HEAD").equals(last));
        check(git(restored,"rev-parse","origin/conflict").equals(other));
        check(git(restored,"status","--porcelain").isEmpty());
        check(Arrays.equals(binary,Files.readAllBytes(restored.resolve("img/asset.bin"))));
        g.dropStash(label,last);
        check(g.stashes().isEmpty());
        reject(()->g.stashTree(label));
        check(!Files.exists(work.resolve("outside")));

        Path bad=bare.resolve("objects").resolve(last.substring(0,2)).resolve(last.substring(2));
        Files.write(bad,utf8("damaged"));
        reject(()->g.tree("HEAD"));
        reject(g::bundle);
    }

    public static void main(String[] args) throws Exception {
        Path work=Files.createTempDirectory("phonegit-test-");
        try {
            run(work);
            System.out.println(checks+" phone Git checks passed, including git fsck, clone, merge-base and bundle restore.");
        } finally {
            try (Stream<Path> entries=Files.walk(work)) {
                Path[] paths=entries.sorted(Comparator.reverseOrder()).toArray(Path[]::new);
                for(Path path:paths) Files.deleteIfExists(path);
            }
        }
    }
}

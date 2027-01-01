package dev.layaider.app;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

public final class GitWireTest {
    static Path base;
    static String run(String...args)throws Exception{
        Process p=new ProcessBuilder(args).directory(base.toFile()).redirectError(ProcessBuilder.Redirect.INHERIT).start();
        byte[] output=read(p.getInputStream());if(p.waitFor()!=0)throw new AssertionError(Arrays.toString(args));
        return new String(output,StandardCharsets.UTF_8).trim();
    }
    static byte[] read(InputStream in)throws IOException{
        ByteArrayOutputStream b=new ByteArrayOutputStream();byte[] tmp=new byte[4096];
        for(int n;(n=in.read(tmp))!=-1;)b.write(tmp,0,n);return b.toByteArray();
    }
    static void check(boolean v){if(!v)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        long now=System.currentTimeMillis()/1000;
        GitWire.Pacing rate=GitWire.Pacing.of("sample",true);
        rate.record(429,-1,0,0,now);
        if(rate.resume()!=now+60)throw new AssertionError("throttle");
        rate.record(429,-1,0,0,now+60);
        if(rate.resume()!=now+180)throw new AssertionError("backoff");
        rate.record(403,0,now+700,120,now);
        if(rate.resume()!=now+701)throw new AssertionError("reset");
        GitWire.Pacing.of("other",true).allow(true);
        GitWire.Pacing.of("sample",false).allow(true);
        base=Files.createTempDirectory("git phone test");
        try{
            run("git","init","--bare","-q","-b","main","remote");
            GitWire x=new GitWire((service,body)->{
                List<String> cmd=new ArrayList<>(Arrays.asList(service,"--stateless-rpc"));
                if(body==null)cmd.add("--advertise-refs");
                cmd.add("remote");
                Process p=new ProcessBuilder(cmd).directory(base.toFile()).redirectError(ProcessBuilder.Redirect.INHERIT).start();
                try(OutputStream out=p.getOutputStream()){if(body!=null)out.write(body);}
                byte[] result=read(p.getInputStream());if(p.waitFor()!=0)throw new IOException(service);return result;
            });
            PhoneGit a=new PhoneGit(base.resolve("a").toFile()),b=new PhoneGit(base.resolve("b").toFile());
            check(x.fetch(a,"main").isEmpty());
            Map<String,byte[]> files=new TreeMap<>();
            files.put("a.txt",GitWire.bytes("first"));files.put("b.txt",GitWire.bytes("second"));
            String first=a.commit(files,"First","Phone User","phone@example.org","");
            files.put("uncommitted",GitWire.bytes("not sent"));
            x.push(a,"main","",first);
            check(first.equals(run("git","-C","remote","rev-parse","HEAD")));
            check(run("git","-C","remote","log","--format=%an").equals("Phone User"));
            check(!run("git","-C","remote","ls-tree","HEAD").contains("uncommitted"));
            run("git","clone","-q","remote","desktop");
            run("git","-C","desktop","config","user.name","Desktop");
            run("git","-C","desktop","config","user.email","laptop@example.org");
            for(int i=0;i<7;i++){
                Files.write(base.resolve("desktop/a.txt"),GitWire.bytes(String.join("",Collections.nCopies(1500,"hello world!"))+i));
                run("git","-C","desktop","add","--chmod=+x","a.txt");
                run("git","-C","desktop","commit","-qm","Desktop "+i);
            }
            run("git","-C","desktop","push","-q");
            String tip=x.fetch(b,"main");
            b.fastForward("",tip,"main");check(b.counts(first)[0]==7);
            check(b.tree("HEAD").size()==2);
            Map<String,byte[]> changed=b.tree("HEAD");changed.remove("b.txt");
            String last=b.commit(changed,"Delete b","B","b@example.org",tip);
            x.push(b,"main",tip,last);
            check(run("git","-C","remote","ls-tree","HEAD").startsWith("100755"));
            check(x.fetch(a,"main").equals(last)&&a.counts(last)[1]==8);
            String other=a.commit(files,"Local","A","a@example.org",first);
            try{x.push(a,"main",first,other);throw new AssertionError();}catch(IOException expected){}
            try{x.push(a,"main",last,other);throw new AssertionError();}catch(IOException expected){}
            try{a.fastForward(other,last,"main");throw new AssertionError();}catch(IOException expected){}
            check(a.head().equals(other));
            check(a.historyBetween(other,last,10).size()==1);
            check(a.historyBetween(last,other,50).size()==8);
            String merged=a.merge(last,"Combine","A","a@example.org",other);
            check(a.counts(last)[0]==2&&a.counts(last)[1]==0);
            x.push(a,"main",last,merged);
            check(run("git","-C","remote","ls-tree","HEAD").startsWith("100755"));
            check(run("git","-C","remote","show","-s","--format=%P").equals(other+" "+last));
            Map<String,byte[]> sensitive=a.tree("HEAD");
            sensitive.put(".env",GitWire.bytes("fixture"));
            String intermediate=a.commitReviewed(sensitive,"Fixture","A","a@example.org",merged);
            sensitive.remove(".env");
            a.commit(sensitive,"Undo","A","a@example.org",intermediate);
            check(a.outgoingPrivate(merged).contains(".env"));
            run("git","-C","remote","fsck","--full");
            a.branchAt("work/offline",merged,a.head());
            Map<String,byte[]> pending=a.tree("HEAD");
            pending.put("pending.md",GitWire.bytes("draft"));
            a.stash("draft",pending,"A","a@example.org",a.head());
            byte[] bundled=a.bundle();
            PhoneGit restored=new PhoneGit(base.resolve("restored").toFile());
            restored.importBundle(new ByteArrayInputStream(bundled));
            check(restored.copyState().equals(a.copyState()));
            check(restored.resolve("work/offline").equals(merged));
            check(restored.stashes().contains("draft"));
            run("git","-C","restored","fsck","--full");
            bundled[bundled.length-1]^=1;
            PhoneGit broken=new PhoneGit(base.resolve("broken").toFile());
            try{broken.importBundle(new ByteArrayInputStream(bundled));throw new AssertionError("checksum");}
            catch(IOException expected){check(broken.head().isEmpty());}
            System.out.println("Offline Git bundle passed: branches, stashes, exact IDs and corrupt pack rejection.");
            System.out.println("Smart Git passed: empty origin, exact IDs, authors, executable mode, delta pack, deletion, divergence and stale refs.");
        }finally{try(java.util.stream.Stream<Path> ps=Files.walk(base)){ps.sorted(Comparator.reverseOrder()).forEach(p->p.toFile().delete());}}
    }
}

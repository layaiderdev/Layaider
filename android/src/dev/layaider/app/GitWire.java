package dev.layaider.app;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.*;

/** Bounded Git smart HTTP v0, single branch, full packs only. No hooks, config or redirects. */
final class GitWire {
    // REST quotas and Git transport throttles have separate lifetimes.
    // Keys are ephemeral fingerprints. No access tokens are stored here.
    static final class Pacing {
        private static final Map<String,Pacing> states=new LinkedHashMap<>();
        private long until,reset,left=-1;
        private int failures;
        static synchronized Pacing of(String token,boolean git)throws IOException{
            try{
                String id=(git?"git":"api")+Base64.getEncoder().encodeToString(
                    MessageDigest.getInstance("SHA-256").digest(bytes(token)));
                Pacing p=states.get(id);
                if(p==null){
                    if(states.size()>=256)states.remove(states.keySet().iterator().next());
                    states.put(id,p=new Pacing());
                }
                return p;
            }catch(java.security.NoSuchAlgorithmException e){throw new IOException("Cannot identify GitHub connection.");}
        }
        synchronized long remaining(){return reset>System.currentTimeMillis()/1000?left:-1;}
        synchronized long resume(){return until;}
        synchronized void allow(boolean background)throws IOException{
            long now=System.currentTimeMillis()/1000;
            long next=background&&left>=0&&left<=10?Math.max(until,reset):until;
            if(now<next)throw new IOException("GitHub paused requests. Retry in "+(next-now)+" seconds.");
        }
        synchronized void record(int status,long value,long end,long wait,long now){
            if(value>=0){left=value;reset=end;}
            if(value==0||wait>0||status==429){
                long retry=Math.max(value==0&&end>0?end+1:0,now+wait);
                if(retry<=now)retry=now+(60L<<Math.min(failures++,5));
                until=Math.max(until,retry);
            }else if(status<400){failures=0;until=0;}
        }
        void observe(HttpURLConnection c,int status){
            long now=System.currentTimeMillis()/1000;
            long retry=c.getHeaderFieldLong("Retry-After",0);
            if(retry<=0&&c.getHeaderField("Retry-After")!=null)
                retry=Math.max(1,c.getHeaderFieldDate("Retry-After",(now+60)*1000)/1000-now);
            // GitHub can signal secondary throttling in a 403 without a retry header.
            // Inspect only a small error prefix. A permission denial is not a cooldown.
            if(status==403&&retry<=0){
                try(InputStream in=c.getErrorStream()){
                    if(in!=null){
                        byte[] buf=new byte[2048];
                        int n=0;
                        while(n<buf.length){
                            int read=in.read(buf,n,buf.length-n);
                            if(read<=0)break;
                            n+=read;
                        }
                        if(new String(buf,0,n,StandardCharsets.UTF_8).toLowerCase(Locale.ROOT).contains("rate limit"))
                            status=429;
                    }
                }catch(IOException ignored){}
            }
            record(status,c.getHeaderFieldLong("X-RateLimit-Remaining",-1),
                c.getHeaderFieldLong("X-RateLimit-Reset",0),retry,now);
        }
    }
    interface Exchange { byte[] request(String service, byte[] request) throws Exception; }
    private final Exchange exchange;
    GitWire(Exchange x){exchange=x;}
    private static final int LIMIT=32*1024*1024;
    private static final String ZERO="0000000000000000000000000000000000000000";
    private static final String[] TYPES={"","commit","tree","blob"};
    static void require(boolean ok,String message)throws IOException{if(!ok)throw new IOException(message);}
    static byte[] bytes(String x){return x.getBytes(StandardCharsets.UTF_8);}
    static GitWire github(String repo,String token)throws IOException{
        require(repo.matches("[A-Za-z0-9-]+/[A-Za-z0-9_.-]+")&&!repo.endsWith("/..")&&!repo.endsWith("/."),"Invalid GitHub repository.");
        return new GitWire((service,body)->{
            Pacing pace=Pacing.of(token,true);pace.allow(false);
            URL url=new URL("https://github.com/"+repo+".git/"+(body==null?"info/refs?service=":"")+service);
            HttpURLConnection c=(HttpURLConnection)url.openConnection();
            try{
                c.setInstanceFollowRedirects(false);c.setUseCaches(false);
                c.setConnectTimeout(18000);c.setReadTimeout(90000);
                c.setRequestProperty("User-Agent","git/2.45.0 (Layaider Android)");
                c.setRequestProperty("Accept-Encoding","identity");
                c.setRequestProperty("Accept","application/x-"+service+(body==null?"-advertisement":"-result"));
                if(!token.isEmpty())c.setRequestProperty("Authorization","Basic "+Base64.getEncoder().encodeToString(bytes("x-access-token:"+token)));
                if(body!=null){
                    c.setRequestMethod("POST");c.setDoOutput(true);
                    c.setRequestProperty("Content-Type","application/x-"+service+"-request");
                    c.setFixedLengthStreamingMode(body.length);
                    try(OutputStream out=c.getOutputStream()){out.write(body);}
                }
                int status=c.getResponseCode();pace.observe(c,status);
                if(status!=200)pace.allow(false);
                require(status==200,"GitHub Git HTTP "+status+". Check the repository, login, branch and token permissions.");
                require(c.getContentType()!=null&&c.getContentType().startsWith("application/x-"+service+"-"),"Unexpected response from GitHub.");
                try(InputStream in=c.getInputStream()){
                    ByteArrayOutputStream buf=new ByteArrayOutputStream();
                    byte[] block=new byte[32768];
                    for(int n;(n=in.read(block))!=-1;){
                        require(buf.size()+n<=LIMIT,"Git pack exceeds 32 MiB. Use a server checkout.");
                        buf.write(block,0,n);
                    }
                    return buf.toByteArray();
                }
            } finally{c.disconnect();}
        });
    }
    private static String line(DataInputStream in)throws Exception{
        byte[] h=new byte[4];in.readFully(h);
        int n=Integer.parseInt(new String(h,StandardCharsets.US_ASCII),16);
        if(n==0)return null;
        require(n>=4&&n<=65520,"Bad Git response.");
        byte[] body=new byte[n-4];in.readFully(body);
        String s=new String(body,StandardCharsets.UTF_8);
        require(!s.startsWith("ERR "),"Git server rejected request. Check access and fetch again.");
        return s.endsWith("\n")?s.substring(0,s.length()-1):s;
    }
    private static byte[] packet(String s){byte[] b=bytes(s);return bytes(String.format(Locale.ROOT,"%04x",b.length+4)+s);}
    private static DataInputStream input(byte[] b){return new DataInputStream(new ByteArrayInputStream(b));}
    private Set<String> capabilities;
    String advertised(String branch,boolean write)throws Exception{
        PhoneGit.validBranch(branch);
        String service=write?"git-receive-pack":"git-upload-pack";
        DataInputStream in=input(exchange.request(service,null));
        String name=line(in);
        if(("# service="+service).equals(name)){require(line(in)==null,"Bad Git service header.");name=line(in);}
        String result="";capabilities=new HashSet<>();
        while(name!=null){
            int nul=name.indexOf(0);
            if(nul>=0){Collections.addAll(capabilities,name.substring(nul+1).trim().split(" "));name=name.substring(0,nul);}
            if(name.endsWith(" refs/heads/"+branch)){
                require(name.indexOf(' ')==40,"Unsupported Git object format.");
                result=PhoneGit.checkedId(name.substring(0,40));
            }
            name=line(in);
        }
        return result;
    }
    String fetch(PhoneGit git,String branch)throws Exception{
        String target=advertised(branch,false);
        if(target.isEmpty())return "";
        if(!git.hasCommit(target)){
            String want="want "+target+(capabilities.contains("ofs-delta")?" ofs-delta":"")+"\n";
            ByteArrayOutputStream req=new ByteArrayOutputStream();
            req.write(packet(want));req.write(bytes("0000"));req.write(packet("done\n"));
            byte[] raw=exchange.request("git-upload-pack",req.toByteArray());
            DataInputStream reply=input(raw);
            require("NAK".equals(line(reply)),"Unexpected fetch negotiation.");
            unpack(git,raw,raw.length-reply.available());
        }
        git.validateHistory(target);
        return target;
    }
    void push(PhoneGit git,String branch,String old,String head)throws Exception{
        require(!head.isEmpty()&&git.head().equals(head),"No matching reviewed commit.");
        require(!head.equals(old),"Already up to date.");
        require(advertised(branch,true).equals(old),"GitHub changed. Fetch and review again.");
        require(capabilities.contains("report-status"),"Server cannot confirm publication.");
        String ref="refs/heads/"+branch;
        ByteArrayOutputStream request=new ByteArrayOutputStream();
        request.write(packet((old.isEmpty()?ZERO:old)+" "+head+" "+ref+"\0report-status\n"));
        request.write(bytes("0000"));
        git.packForPush(new FilterOutputStream(request){
            public void write(int v)throws IOException{require(request.size()<LIMIT,"Push exceeds 32 MiB.");out.write(v);}
            public void write(byte[] b,int off,int len)throws IOException{require(request.size()+len<=LIMIT,"Push exceeds 32 MiB.");out.write(b,off,len);}
        },old,head);
        DataInputStream in=input(exchange.request("git-receive-pack",request.toByteArray()));
        require("unpack ok".equals(line(in))&&("ok "+ref).equals(line(in)),"Push rejected. Check branch protection and permissions, then fetch again.");
        require(advertised(branch,false).equals(head),"Push sent but tip not confirmed. Fetch before retrying.");
    }
    private static int size(DataInputStream in,int shift,long n,int prev)throws Exception{
        while((prev&128)!=0){require(shift<29,"Bad size.");prev=in.readUnsignedByte();n|=(long)(prev&127)<<shift;shift+=7;}
        require(n<=WorkspaceFiles.FILE,"Object exceeds 8 MiB.");return (int)n;
    }
    private static byte[] delta(byte[] base,byte[] patch)throws Exception{
        DataInputStream in=input(patch);
        require(size(in,0,0,128)==base.length,"Invalid delta base.");
        byte[] data=new byte[size(in,0,0,128)];int pos=0;
        while(in.available()>0){
            int op=in.readUnsignedByte(),len=op;
            if((op&128)!=0){
                long off=0;len=0;
                for(int i=0;i<4;i++)if((op&(1<<i))!=0)off|=(long)in.readUnsignedByte()<<(8*i);
                for(int i=0;i<3;i++)if((op&(16<<i))!=0)len|=in.readUnsignedByte()<<(8*i);
                if(len==0)len=65536;
                require(off+len<=base.length&&pos+len<=data.length,"Invalid delta range.");
                System.arraycopy(base,(int)off,data,pos,len);
            }else{
                require(len>0&&pos+len<=data.length,"Invalid delta literal.");
                in.readFully(data,pos,len);
            }
            pos+=len;
        }
        require(pos==data.length,"Truncated Git delta.");return data;
    }
    private static final class Entry{
        String id,baseId;int type,offset,length,source;
        Entry base;
    }
    private static byte[] inflate(byte[] raw,int start,int stop,int len)throws Exception{
        Inflater z=new Inflater();
        try{
            z.setInput(raw,start,stop-start);byte[] data=new byte[len+1];int n=0;
            while(!z.finished()&&n<=len){
                int read=z.inflate(data,n,data.length-n);require(read>0||z.finished(),"Truncated pack data.");n+=read;
            }
            require(n==len&&z.finished(),"Wrong Git object size.");
            return Arrays.copyOf(data,n);
        } finally{z.end();}
    }
    static void unpack(PhoneGit git,byte[] raw,int start)throws Exception{
        int stop=raw.length-20;
        require(stop>=start+12&&raw.length<=LIMIT,"Incomplete pack.");
        MessageDigest md=MessageDigest.getInstance("SHA-1");md.update(raw,start,stop-start);
        require(MessageDigest.isEqual(md.digest(),Arrays.copyOfRange(raw,stop,raw.length)),"Git pack checksum failed.");
        DataInputStream in=new DataInputStream(new ByteArrayInputStream(raw,start,stop-start));
        require(in.readInt()==0x5041434b&&in.readInt()==2,"Unsupported pack version.");
        int count=in.readInt();require(count>=0&&count<=50000,"Use a server for this many Git objects.");
        Map<Integer,Entry> positions=new HashMap<>();
        Map<String,Entry> ids=new HashMap<>();
        List<Entry> pending=new ArrayList<>();long total=0;
        for(int i=0;i<count;i++){
            Entry e=new Entry();e.offset=stop-in.available();
            int first=in.readUnsignedByte();e.type=(first>>4)&7;e.length=size(in,4,first&15,first);
            require((total+=e.length)<=160L*1024*1024,"Git history too large for phone.");
            if(e.type==6){
                int v=in.readUnsignedByte();long back=v&127;
                while((v&128)!=0){require(back<LIMIT,"Invalid delta distance.");v=in.readUnsignedByte();back=((back+1)<<7)+(v&127);}
                e.base=positions.get(e.offset-(int)back);require(e.base!=null,"Missing delta base.");
            }else if(e.type==7){
                byte[] id=new byte[20];in.readFully(id);e.baseId=PhoneGit.hex(id);
            }else require(e.type>=1&&e.type<=3,"Unsupported object in branch.");
            positions.put(e.offset,e);e.source=stop-in.available();
            Inflater z=new Inflater();
            try{
                z.setInput(raw,e.source,stop-e.source);byte[] buf=new byte[16384];
                while(!z.finished()){
                    int n=z.inflate(buf);require((n>0||z.finished())&&z.getBytesWritten()<=e.length,"Invalid compressed Git object.");
                }
                require(z.getBytesWritten()==e.length&&in.skipBytes(z.getTotalIn())==z.getTotalIn(),"Truncated object.");
            }finally{z.end();}
            pending.add(e);
        }
        require(in.available()==0,"Unexpected bytes in pack.");
        for(int pass=0;!pending.isEmpty();pass++){
            int before=pending.size();require(pass<128,"Excessive Git delta depth.");
            List<Entry> later=new ArrayList<>();
            for(Entry e:pending){
                if(e.baseId!=null)e.base=ids.get(e.baseId);
                if(e.type>=6&&(e.base==null||e.base.id==null)){later.add(e);continue;}
                byte[] data=inflate(raw,e.source,stop,e.length);
                if(e.type>=6){
                    e.type=e.base.type;data=delta(git.read(e.base.id,TYPES[e.type]),data);
                    require((total+=data.length)<=160L*1024*1024,"Expanded history too large for phone.");
                }
                e.id=git.put(TYPES[e.type],data);ids.put(e.id,e);
            }
            require(later.size()<before,"Incomplete or thin Git pack.");pending=later;
        }
    }
}

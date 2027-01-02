package dev.layaider.app;

import java.nio.charset.StandardCharsets;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Preserve unrelated settings (including the original encoding) during a single-file edit. */
final class TermuxProperties {
    static final int LIMIT=256*1024;
    static boolean validPath(String id) {
        return id!=null && id.matches("/data/(?:data|user/[0-9]+)/com\\.termux/files/home/\\.termux/termux\\.properties");
    }
    static byte[] change(byte[] data,boolean enable) throws IOException {
        String text=new String(data,StandardCharsets.ISO_8859_1);
        for(String line:text.split("\\r\\n|\\r|\\n")){
            String s=line.trim();
            if(s.startsWith("#")||s.startsWith("!"))continue;
            if(s.endsWith("\\")||s.indexOf(0)>=0||s.split("[\\s:=]",2)[0].contains("\\"))
                throw new IOException("Complex settings. Review the file in Termux.");
        }
        Matcher m=Pattern.compile("(?m)^[ \\t\\f]*allow-external-apps(?:[ \\t\\f:=][^\\r\\n]*)?(?=\\r?$)").matcher(text);
        StringBuffer out=new StringBuffer();
        String value="allow-external-apps="+enable;
        boolean found=false;
        while(m.find()){
            m.appendReplacement(out,found?"":value);
            found=true;
        }
        m.appendTail(out);
        if(!found){
            String line=text.contains("\r\n")?"\r\n":"\n";
            if(!text.isEmpty()&&!text.endsWith("\n")&&!text.endsWith("\r"))out.append(line);
            out.append(value).append(line);
        }
        byte[] result=out.toString().getBytes(StandardCharsets.ISO_8859_1);
        if(result.length>LIMIT)throw new IOException("Settings too large. Review manually in Termux.");
        return result;
    }
}

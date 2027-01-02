package dev.layaider.app;

import java.nio.charset.StandardCharsets;
import java.io.IOException;

public final class TermuxPropertiesTest {
    private static void check(boolean ok){if(!ok)throw new AssertionError();}
    private static String edit(String s,boolean state)throws Exception{
        return new String(TermuxProperties.change(s.getBytes(StandardCharsets.UTF_8),state),StandardCharsets.UTF_8);
    }
    public static void main(String[] args)throws Exception{
        String base="/data/data/com.termux/files/home/.termux/termux.properties";
        check(TermuxProperties.validPath(base));
        check(TermuxProperties.validPath(base.replace("/data/data/","/data/user/0/")));
        check(!TermuxProperties.validPath(base+".backup"));
        check(!TermuxProperties.validPath(base.replace("/.termux/","/other/")));
        check(!TermuxProperties.validPath(base.replace("com.termux","other")));
        String header="# allow-external-apps=false\r\nextra-keys=ñ\r\n";
        String value=edit(header+"  allow-external-apps : false\r\nallow-external-apps=false",true);
        check(value.equals(header+"allow-external-apps=true\r\n"));
        check(edit(value,true).equals(value));
        check(edit(value,false).equals(header+"allow-external-apps=false\r\n"));
        check(edit("other=1",true).equals("other=1\nallow-external-apps=true\n"));
        check(edit("",false).equals("allow-external-apps=false\n"));
        try {edit("custom=split\\\nallow-external-apps=false\n",true);throw new AssertionError();}
        catch(IOException expected){}
        System.out.println("Termux property tests passed");
    }
}

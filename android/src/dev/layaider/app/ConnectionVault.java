package dev.layaider.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Base64;
import java.util.TreeSet;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Only metadata and opaque connection IDs cross the bridge on reads. */
final class ConnectionVault {
    private static final String ALIAS="dev.layaider.github.v1";
    private final SharedPreferences prefs;

    ConnectionVault(Context context){
        prefs=context.getSharedPreferences("github-connections",Context.MODE_PRIVATE);
    }
    private static SecretKey key(boolean create) throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing=(SecretKey)store.getKey(ALIAS,null);
        if(existing!=null)return existing;
        if(!create)throw new IOException("Missing connection key.");
        KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private static byte[] aad(String id,String login){
        return (ALIAS+"|"+id+"|"+login).getBytes(StandardCharsets.UTF_8);
    }
    private JSONObject record(String id) throws Exception {
        if(id.isEmpty()||!prefs.contains(id))throw new IOException("Connection removed. Choose a saved account or add a token.");
        return new JSONObject(prefs.getString(id,""));
    }
    private JSONObject metadata(String id,JSONObject r) throws Exception {
        return new JSONObject().put("id",id).put("login",r.getString("login")).put("label",r.getString("label")).put("githubId",r.optString("githubId","")).put("name",r.optString("name",""));
    }
    JSONObject profile(String id) throws Exception {
        return metadata(id,record(id));
    }
    JSONArray list() throws Exception {
        JSONArray result=new JSONArray();
        for(String id:new TreeSet<>(prefs.getAll().keySet())) result.put(metadata(id,record(id)));
        return result;
    }
    JSONObject save(JSONObject a) throws Exception {
        String id=a.optString("account",""), token=a.getString("token").trim();
        JSONObject u=new Hub("layaiderdev/Layaider","",token).verifiedUser();
        String login=u.getString("login");
        if(a.has("expectedId")&&!u.getString("githubId").equals(a.getString("expectedId")))throw new IOException("GitHub identity changed.");
        if(login.isEmpty())throw new IOException("Enter your GitHub token.");
        if(!id.isEmpty()&&!record(id).getString("login").equalsIgnoreCase(login))
            throw new IOException("This token belongs to another login. Add a new connection instead.");
        String label=a.optString("label","").trim();
        if(label.isEmpty())label=id.isEmpty()?login:record(id).getString("label");
        if(label.length()>60)throw new IOException("Use a connection name up to 60 characters.");
        for(String other:prefs.getAll().keySet())
            if(!other.equals(id)&&record(other).getString("label").equalsIgnoreCase(label))
                throw new IOException("Name this connection separately or select the saved connection to replace its token.");
        if(id.isEmpty()) id=UUID.randomUUID().toString();
        JSONObject r=new JSONObject().put("login",login).put("label",label).put("githubId",u.getString("githubId")).put("name",u.optString("name",""));
        try {
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,key(true));
            cipher.updateAAD(aad(id,login));
            r.put("body",Base64.getEncoder().encodeToString(cipher.doFinal(token.getBytes(StandardCharsets.UTF_8))));
            r.put("iv",Base64.getEncoder().encodeToString(cipher.getIV()));
            if(!prefs.edit().putString(id,r.toString()).commit())throw new IOException();
        } catch(Exception e){
            throw new IOException("Could not save the token. Check Android Keystore and free storage, then retry.");
        }
        return metadata(id,r);
    }
    JSONObject verify(String id) throws Exception {
        JSONObject r=record(id);
        JSONObject u=new Hub("layaiderdev/Layaider","",unlock(id,r)).verifiedUser();
        if(!r.getString("login").equalsIgnoreCase(u.getString("login"))||
           !r.optString("githubId",u.getString("githubId")).equals(u.getString("githubId")))
            throw new IOException("GitHub account changed. Review this connection.");
        r.put("githubId",u.getString("githubId")).put("name",u.optString("name",""));
        if(!prefs.edit().putString(id,r.toString()).commit())throw new IOException("Could not save verified profile.");
        return metadata(id,r);
    }
    JSONObject exportVerified(String id,String expected) throws Exception {
        JSONObject r=record(id);
        String token=unlock(id,r);
        JSONObject u=new Hub("layaiderdev/Layaider","",token).verifiedUser();
        if(!expected.equalsIgnoreCase(u.getString("login")))throw new IOException("Check the GitHub identity.");
        return u.put("token",token).put("label",r.getString("label"));
    }
    private String unlock(String id,JSONObject r) throws Exception {
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.getDecoder().decode(r.getString("iv"))));
        cipher.updateAAD(aad(id,r.getString("login")));
        return new String(cipher.doFinal(Base64.getDecoder().decode(r.getString("body"))),StandardCharsets.UTF_8);
    }
    Hub connect(JSONObject a) throws Exception {
        String id=a.optString("account",""), token="";
        if(!id.isEmpty()){
            JSONObject r=record(id);
            try {
                Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.getDecoder().decode(r.getString("iv"))));
                cipher.updateAAD(aad(id,r.getString("login")));
                token=new String(cipher.doFinal(Base64.getDecoder().decode(r.getString("body"))),StandardCharsets.UTF_8);
            } catch(Exception e){
                throw new IOException("Cannot unlock this connection. Replace its token or forget it and reconnect.");
            }
        }
        return new Hub(a.getString("remote"),a.optString("ref",""),token);
    }
    boolean forget(String id) throws IOException {
        if(!prefs.edit().remove(id).commit())throw new IOException("Could not remove this connection. Check storage.");
        return true;
    }
}

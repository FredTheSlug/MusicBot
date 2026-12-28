/*
 * Copyright 2026 Fred (https://github.com/FredTheSlug/MusicBot).
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package com.jagrosh.jmusicbot.web;

import io.javalin.Javalin;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.util.Set;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static org.junit.Assert.*;

/**
 * A sign-in made before a restart is still good after it: the web server's session checks (the /api/* middleware;
 * the live-update socket uses the same lookup) read the store that was loaded from web-sessions.json.
 */
public class WebSessionRestartTest
{
    private static final String ID = "3f2b8c1e-7a4d-4e9b-9c21-5d6e7f8a9b0c";

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private Path file;
    private WebServer web;
    private Javalin app;

    @Before
    public void signInThenRestart() throws Exception
    {
        file = tmp.newFolder("bot").toPath().resolve(SessionStore.FILE_NAME);
        SessionStore beforeRestart = new SessionStore(file, Clock.systemUTC());
        beforeRestart.load();
        beforeRestart.put(ID, new AuthSession(System.currentTimeMillis(), 42L, "Fred", "0", "", Set.of(111L)));

        // the restart: a fresh store from the same file, loaded as WebServer.start() loads it
        web = new WebServer(null, new SessionStore(file, Clock.systemUTC()));
        web.startSessions();
        app = Javalin.create();
        app.before("/api/*", web::authMiddleware);
        app.get("/api/probe", ctx -> ctx.result("ok"));
        app.post("/api/logout", web::handleLogout);
        app.start("127.0.0.1", 0);
    }

    @After
    public void stopServer()
    {
        app.stop();
        web.stopSessions();
    }

    private HttpResponse<String> send(HttpRequest.Builder request) throws Exception
    {
        return HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private HttpRequest.Builder to(String path)
    {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + app.port() + path));
    }

    private static String sha256Hex(String s) throws Exception
    {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder();
        for (byte b : digest)
            hex.append(String.format("%02x", b));
        return hex.toString();
    }

    @Test
    public void theCookieFromBeforeTheRestartStillSignsIn() throws Exception
    {
        HttpResponse<String> resp = send(to("/api/probe").header("Cookie", "JMBSESSION=" + ID).GET());

        assertEquals(200, resp.statusCode());
        assertEquals("ok", resp.body());
    }

    @Test
    public void theDesktopAppsBearerTokenStillSignsIn() throws Exception
    {
        HttpResponse<String> resp = send(to("/api/probe").header("Authorization", "Bearer " + ID).GET());

        assertEquals(200, resp.statusCode());
    }

    @Test
    public void theHashInTheFileIsNotASessionCookie() throws Exception
    {
        HttpResponse<String> resp = send(to("/api/probe").header("Cookie", "JMBSESSION=" + sha256Hex(ID)).GET());

        assertEquals(401, resp.statusCode());
    }

    @Test
    public void logoutRemovesTheSignInFromTheFile() throws Exception
    {
        assertTrue(new String(Files.readAllBytes(file), StandardCharsets.UTF_8).contains(sha256Hex(ID)));

        HttpResponse<String> out = send(to("/api/logout").header("Cookie", "JMBSESSION=" + ID)
                .POST(HttpRequest.BodyPublishers.noBody()));

        assertEquals(200, out.statusCode());
        assertFalse("logout left the sign-in in the file",
                new String(Files.readAllBytes(file), StandardCharsets.UTF_8).contains(sha256Hex(ID)));
        SessionStore nextRestart = new SessionStore(file, Clock.systemUTC());
        nextRestart.load();
        assertNull(nextRestart.find(ID));
        assertEquals(401, send(to("/api/probe").header("Cookie", "JMBSESSION=" + ID).GET()).statusCode());
    }

    @Test
    public void bearerLogoutRemovesTheSignInFromTheFile() throws Exception
    {
        HttpResponse<String> out = send(to("/api/logout").header("Authorization", "Bearer " + ID)
                .POST(HttpRequest.BodyPublishers.noBody()));

        assertEquals(200, out.statusCode());
        assertFalse(new String(Files.readAllBytes(file), StandardCharsets.UTF_8).contains(sha256Hex(ID)));
        assertEquals(401, send(to("/api/probe").header("Authorization", "Bearer " + ID).GET()).statusCode());
    }
}

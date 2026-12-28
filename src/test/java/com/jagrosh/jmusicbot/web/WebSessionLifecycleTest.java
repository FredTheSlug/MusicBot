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

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static org.junit.Assert.*;

/**
 * The web server loads the sign-ins when it starts, and saves their last-use times when it stops, and also when the
 * JVM exits without stop() (a systemd stop or restart is a SIGTERM, which never reaches stop()).
 */
public class WebSessionLifecycleTest
{
    private static final String ID = "3f2b8c1e-7a4d-4e9b-9c21-5d6e7f8a9b0c";
    private static final long NOW = 1_767_000_000_000L;
    private static final long DAY = TimeUnit.DAYS.toMillis(1);

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private Path file;
    private SessionStore store;
    private WebServer web;

    @Before
    public void signedInTwentyDaysAgo() throws Exception
    {
        file = tmp.newFolder("bot").toPath().resolve(SessionStore.FILE_NAME);
        Clock clock = Clock.fixed(Instant.ofEpochMilli(NOW), ZoneOffset.UTC);
        SessionStore earlier = new SessionStore(file, clock);
        earlier.load();
        earlier.put(ID, new AuthSession(NOW - 20 * DAY, 42L, "Fred", "0", "", Set.of(111L)));
        store = new SessionStore(file, clock);
        web = new WebServer(null, store);
    }

    @After
    public void stop()
    {
        web.stopSessions(); // lets go of the exit save, so the test JVM doesn't keep it
    }

    private long lastUseInFile() throws Exception
    {
        JSONObject root = new JSONObject(new String(Files.readAllBytes(file), StandardCharsets.UTF_8));
        return root.getJSONArray("sessions").getJSONObject(0).getLong("lastUsedMs");
    }

    @Test
    public void startLoadsTheSavedSignIns()
    {
        web.startSessions();

        assertNotNull(store.find(ID));
    }

    @Test
    public void startRegistersASaveForTheJvmsExit()
    {
        web.startSessions();

        Thread hook = web.sessionsSaveOnExit();
        assertNotNull("no save at the JVM's exit", hook);
        assertTrue("the exit save is not a JVM shutdown hook", Runtime.getRuntime().removeShutdownHook(hook));
    }

    @Test
    public void theExitSaveKeepsTheLastUse() throws Exception
    {
        web.startSessions();
        assertNotNull(store.find(ID)); // a request, now

        web.sessionsSaveOnExit().run(); // what the JVM runs on a SIGTERM

        assertEquals(NOW, lastUseInFile());
    }

    @Test
    public void stopSavesAndLetsGoOfTheExitSave() throws Exception
    {
        web.startSessions();
        Thread hook = web.sessionsSaveOnExit();
        assertNotNull(store.find(ID));

        web.stopSessions();

        assertEquals(NOW, lastUseInFile());
        assertNull(web.sessionsSaveOnExit());
        assertFalse("stop() left the exit save registered", Runtime.getRuntime().removeShutdownHook(hook));
    }

    @Test
    public void savingTwiceIsHarmless() throws Exception
    {
        // stop() from inside the JVM's exit (JDA's shutdown hook ends in Bot.shutdown()) can't take the hook off: both run
        web.startSessions();
        Thread hook = web.sessionsSaveOnExit();
        assertNotNull(store.find(ID));
        hook.run();
        byte[] saved = Files.readAllBytes(file);

        web.stopSessions();
        hook.run();

        assertArrayEquals(saved, Files.readAllBytes(file));
        assertEquals(NOW, lastUseInFile());
    }
}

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

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxyUtil;
import ch.qos.logback.core.read.ListAppender;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermission;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.slf4j.LoggerFactory;
import static org.junit.Assert.*;

/**
 * Web sign-ins are kept in web-sessions.json so a restart doesn't sign everyone out. The file holds the SHA-256 of
 * each session id, never the id itself.
 */
public class SessionStoreTest
{
    private static final long NOW = 1_767_000_000_000L;
    private static final long DAY = TimeUnit.DAYS.toMillis(1);
    private static final String ID = "3f2b8c1e-7a4d-4e9b-9c21-5d6e7f8a9b0c";
    private static final String OTHER_ID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    /** 18000000000000000000 is above Long.MAX_VALUE: as a signed long it is negative. */
    private static final long BIG_GUILD = Long.parseUnsignedLong("18000000000000000000");

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private Path dir;
    private Path file;
    private final Clock clock = Clock.fixed(Instant.ofEpochMilli(NOW), ZoneOffset.UTC);
    private Logger storeLog;
    private ListAppender<ILoggingEvent> logged;

    @Before
    public void setUp() throws IOException
    {
        dir = tmp.newFolder("bot").toPath();
        file = dir.resolve(SessionStore.FILE_NAME);
        storeLog = (Logger) LoggerFactory.getLogger(SessionStore.class);
        logged = new ListAppender<>();
        logged.start();
        storeLog.addAppender(logged);
        storeLog.setLevel(Level.DEBUG);
    }

    @After
    public void tearDown()
    {
        storeLog.detachAppender(logged);
        storeLog.setLevel(null);
    }

    private static AuthSession session(long lastUsedMs, long userId, String name, Set<Long> guilds)
    {
        return new AuthSession(lastUsedMs, userId, name, "0", "https://cdn.example/avatar/" + userId + ".png", guilds);
    }

    private SessionStore restarted()
    {
        SessionStore store = new SessionStore(file, clock);
        store.load();
        return store;
    }

    private static String sha256Hex(String s) throws Exception
    {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder();
        for (byte b : digest)
            hex.append(String.format("%02x", b));
        return hex.toString();
    }

    private String fileText() throws IOException
    {
        return new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
    }

    private List<String> filesInDir() throws IOException
    {
        try (Stream<Path> list = Files.list(dir))
        {
            return list.map(p -> p.getFileName().toString()).sorted().collect(Collectors.toList());
        }
    }

    @Test
    public void savedSessionsComeBackAfterARestart()
    {
        SessionStore before = new SessionStore(file, clock);
        before.load();
        before.put(ID, session(NOW - DAY, 123456789012345678L, "Fred", Set.of(111L, BIG_GUILD)));

        AuthSession back = restarted().find(ID);

        assertNotNull("the sign-in is gone after a restart", back);
        assertEquals(123456789012345678L, back.discordUserId);
        assertEquals("Fred", back.displayName);
        assertEquals("0", back.discriminator);
        assertEquals("https://cdn.example/avatar/123456789012345678.png", back.avatarUrl);
        assertEquals(Set.of(111L, BIG_GUILD), back.oauthGuildIds);
    }

    @Test
    public void idsAreSavedAsUnsignedStrings() throws IOException
    {
        SessionStore store = new SessionStore(file, clock);
        store.load();
        store.put(ID, session(NOW, Long.parseUnsignedLong("17000000000000000000"), "Fred", Set.of(BIG_GUILD)));

        JSONObject root = new JSONObject(fileText());
        assertEquals(1, root.getInt("format"));
        JSONObject saved = root.getJSONArray("sessions").getJSONObject(0);
        assertEquals("17000000000000000000", saved.getString("discordUserId"));
        assertEquals("18000000000000000000", saved.getJSONArray("oauthGuildIds").getString(0));
        assertEquals(NOW, saved.getLong("lastUsedMs"));
    }

    @Test
    public void theFileNeverHoldsTheSessionId() throws Exception
    {
        SessionStore store = new SessionStore(file, clock);
        store.load();
        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));
        store.put(OTHER_ID, session(NOW, 43L, "Pal", Set.of(111L)));

        String text = fileText();
        assertFalse("a usable session id is on disk", text.contains(ID));
        assertFalse("a usable session id is on disk", text.contains(OTHER_ID));
        assertTrue("the id's SHA-256 is missing", text.contains(sha256Hex(ID)));
        assertTrue("the id's SHA-256 is missing", text.contains(sha256Hex(OTHER_ID)));
    }

    @Test
    public void theSavedHashIsNotASessionId() throws Exception
    {
        SessionStore store = new SessionStore(file, clock);
        store.load();
        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));

        assertNull("the hash from the file signs in", restarted().find(sha256Hex(ID)));
    }

    @Test
    public void expiredSessionsAreDroppedOnLoad() throws Exception
    {
        SessionStore before = new SessionStore(file, clock);
        before.load();
        before.put(ID, session(NOW - 31 * DAY, 42L, "Old", Set.of(111L)));
        before.put(OTHER_ID, session(NOW - 29 * DAY, 43L, "Recent", Set.of(111L)));

        SessionStore after = restarted();
        after.saveIfDirty();

        String text = fileText();
        assertFalse("an expired session survived the load", text.contains(sha256Hex(ID)));
        assertTrue(text.contains(sha256Hex(OTHER_ID)));
        assertNull(after.find(ID));
        assertNotNull(after.find(OTHER_ID));
    }

    @Test
    public void aMissingFileStartsEmpty() throws IOException
    {
        SessionStore store = restarted();

        assertNull(store.find(ID));
        assertEquals("loading created a file", List.of(), filesInDir());
        assertTrue("a missing file is not a problem", warnings().isEmpty());
    }

    /** One saved session as the file holds it. */
    private static String entry(String id, String userId, String name) throws Exception
    {
        return entry(id, userId, name, NOW);
    }

    private static String entry(String id, String userId, String name, long lastUsedMs) throws Exception
    {
        return "{\"hash\":\"" + sha256Hex(id) + "\",\"discordUserId\":\"" + userId + "\",\"displayName\":\"" + name
                + "\",\"discriminator\":\"0\",\"avatarUrl\":\"\",\"oauthGuildIds\":[\"111\"],\"lastUsedMs\":" + lastUsedMs + "}";
    }

    @Test
    public void aCorruptFileStartsEmptyAndIsKept() throws Exception
    {
        List<String> corrupt = Arrays.asList(
                "{not json",
                "",
                "[]",
                "{\"format\":2,\"sessions\":[" + entry(ID, "42", "Fred") + "]}",
                "{\"format\":1}",
                "{\"format\":1,\"sessions\":{}}");
        for (String content : corrupt)
        {
            Files.deleteIfExists(dir.resolve(SessionStore.FILE_NAME + ".bad"));
            Files.write(file, content.getBytes(StandardCharsets.UTF_8));
            logged.list.clear();

            SessionStore store = restarted();

            assertNull(content, store.find(ID));
            assertFalse(content, Files.exists(file));
            assertArrayEquals(content, content.getBytes(StandardCharsets.UTF_8),
                    Files.readAllBytes(dir.resolve(SessionStore.FILE_NAME + ".bad")));
            assertEquals(content, 1, warnings().size());
        }
    }

    @Test
    public void aBadEntryIsSkippedAndTheRestKept() throws Exception
    {
        String third = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
        String secret = "SecretName";
        List<String> bad = Arrays.asList(
                "{\"hash\":\"zz\",\"displayName\":\"" + secret + "\"}",      // not a hash, and incomplete
                entry(third, "forty-two", secret),                              // not a user id
                "17",                                                           // not a session at all
                entry(third, "44", secret).replace(",\"lastUsedMs\":" + NOW, "")); // no last use
        Files.write(file, ("{\"format\":1,\"sessions\":[" + entry(ID, "42", "Fred") + "," + String.join(",", bad) + ","
                + entry(OTHER_ID, "43", "Pal") + "]}").getBytes(StandardCharsets.UTF_8));

        SessionStore store = restarted();

        assertNotNull("a good session was lost with the bad ones", store.find(ID));
        assertNotNull("a good session was lost with the bad ones", store.find(OTHER_ID));
        assertNull(store.find(third));
        assertTrue("a file with good sessions in it was set aside", Files.exists(file));
        assertFalse(Files.exists(dir.resolve(SessionStore.FILE_NAME + ".bad")));
        List<ILoggingEvent> warned = warnings();
        assertEquals("one warning for all the bad entries", 1, warned.size());
        String line = warned.get(0).getFormattedMessage();
        assertTrue(line, line.startsWith("Skipped 4 unreadable web sign-in(s) in "));
        assertFalse("the warning quotes an entry", line.contains(secret));
        assertFalse("the warning quotes an entry", line.contains(sha256Hex(third)));
    }

    @Test
    public void leftoverTempFilesAreDeletedOnLoad() throws Exception
    {
        SessionStore before = new SessionStore(file, clock);
        before.load();
        before.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));
        // a save the bot didn't finish (it stopped mid-save)
        Files.write(dir.resolve(SessionStore.FILE_NAME + ".4417726385.tmp"), "{\"format\":1,\"sess".getBytes(StandardCharsets.UTF_8));
        Files.write(dir.resolve(SessionStore.FILE_NAME + ".12.tmp"), new byte[0]);
        // not the store's
        Files.write(dir.resolve("other.tmp"), new byte[0]);
        Files.write(dir.resolve(SessionStore.FILE_NAME + ".bad"), "{not json".getBytes(StandardCharsets.UTF_8));

        SessionStore store = restarted();

        assertEquals(List.of("other.tmp", SessionStore.FILE_NAME, SessionStore.FILE_NAME + ".bad"), filesInDir());
        assertNotNull(store.find(ID));
    }

    @Test
    public void aLastUseBeforeTheEpochOrMoreThanADayAheadIsMalformed() throws Exception
    {
        String third = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
        String fourth = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
        Files.write(file, ("{\"format\":1,\"sessions\":[" + entry(ID, "42", "Fred")
                + "," + entry(OTHER_ID, "43", "Pal", NOW + DAY)          // a clock a day ahead: still fine
                + "," + entry(third, "44", "Neg", -1)                    // before 1970
                + "," + entry(fourth, "45", "Ahead", NOW + DAY + 1)      // further ahead than any clock is off
                + "]}").getBytes(StandardCharsets.UTF_8));

        SessionStore store = restarted();

        assertNotNull(store.find(ID));
        assertNotNull(store.find(OTHER_ID));
        assertNull("a last use in the future made a session that never expires", store.find(fourth));
        assertNull(store.find(third));
        List<ILoggingEvent> warned = warnings();
        assertEquals(1, warned.size());
        assertTrue(warned.get(0).getFormattedMessage(),
                warned.get(0).getFormattedMessage().startsWith("Skipped 2 unreadable web sign-in(s) in "));
    }

    @Test
    public void aTempFileThatCannotBeDeletedDoesNotStopTheCleanup() throws Exception
    {
        // a "temp file" that can't be deleted: a folder with something in it
        Path stuck = dir.resolve(SessionStore.FILE_NAME + ".5.tmp");
        Files.createDirectory(stuck);
        Files.write(stuck.resolve("in-the-way"), new byte[1]);
        // leftovers named to come before it and after it in the listing
        for (int i = 0; i < 10; i++)
            Files.write(dir.resolve(SessionStore.FILE_NAME + "." + i + "1.tmp"), new byte[0]);

        restarted();

        assertEquals("the cleanup stopped at the one it couldn't delete",
                List.of(SessionStore.FILE_NAME + ".5.tmp"), filesInDir());
        assertEquals(1, warnings().size());
    }

    @Test
    public void whenACorruptFileCannotBeKeptAsideNothingIsSavedOverIt() throws Exception
    {
        // the move to .bad can't replace a folder with something in it
        Path bad = dir.resolve(SessionStore.FILE_NAME + ".bad");
        Files.createDirectory(bad);
        Files.write(bad.resolve("in-the-way"), new byte[1]);
        Files.write(file, "{not json".getBytes(StandardCharsets.UTF_8));

        SessionStore store = restarted();
        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));
        assertNotNull("a sign-in works in memory", store.find(ID));
        store.saveIfDirty(); // the hourly save
        store.put(OTHER_ID, session(NOW, 43L, "Pal", Set.of(111L)));
        assertTrue(store.remove(OTHER_ID));

        assertArrayEquals("the unreadable file was saved over", "{not json".getBytes(StandardCharsets.UTF_8),
                Files.readAllBytes(file));
        assertEquals(List.of(SessionStore.FILE_NAME, SessionStore.FILE_NAME + ".bad"), filesInDir());
        assertEquals("one warning, not one per save", 1, warnings().size());
    }

    @Test
    public void theTempFileIsOpenedWithoutFollowingLinks()
    {
        // the temp file is made by createTempFile (O_EXCL); its write opens it again by path, which must not follow
        // a symlink put there meanwhile, nor make a file of its own
        assertTrue(SessionStore.TEMP_WRITE_OPTIONS.contains(LinkOption.NOFOLLOW_LINKS));
        assertFalse(SessionStore.TEMP_WRITE_OPTIONS.contains(StandardOpenOption.CREATE));
        assertFalse(SessionStore.TEMP_WRITE_OPTIONS.contains(StandardOpenOption.CREATE_NEW));
    }

    @Test
    public void aSymlinkSwappedInAtTheTempPathIsNotFollowed() throws Exception
    {
        // Windows lets only some accounts make symlinks; POSIX systems always can
        Assume.assumeTrue("no POSIX here", FileSystems.getDefault().supportedFileAttributeViews().contains("posix"));
        Path victim = tmp.newFile("victim.txt").toPath(); // another file the bot's user may write
        Files.write(victim, "keep me".getBytes(StandardCharsets.UTF_8));
        SessionStore store = new SessionStore(file, clock, (temp, data) ->
        {
            // between the temp file's creation and its write, someone puts a symlink in its place
            Files.delete(temp);
            Files.createSymbolicLink(temp, victim);
            SessionStore.writeAndSync(temp, data);
        });
        store.load();

        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));

        assertEquals("the write followed the symlink", "keep me",
                new String(Files.readAllBytes(victim), StandardCharsets.UTF_8));
        assertFalse("the symlink was moved into place", Files.isSymbolicLink(file));
        assertEquals("the symlink was left behind", List.of(), filesInDir());
        assertNotNull("the sign-in still works in memory", store.find(ID));
    }

    @Test
    public void afterACorruptFileTheNextSignInStartsAFreshFile() throws Exception
    {
        Files.write(file, "{not json".getBytes(StandardCharsets.UTF_8));
        SessionStore store = restarted();

        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));

        assertNotNull(restarted().find(ID));
        assertArrayEquals("{not json".getBytes(StandardCharsets.UTF_8),
                Files.readAllBytes(dir.resolve(SessionStore.FILE_NAME + ".bad")));
    }

    @Test
    public void writesAreAtomic() throws Exception
    {
        AtomicBoolean failing = new AtomicBoolean(false);
        AtomicReference<Path> tempUsed = new AtomicReference<>();
        SessionStore store = new SessionStore(file, clock, (temp, data) ->
        {
            tempUsed.set(temp);
            if (failing.get())
            {
                Files.write(temp, Arrays.copyOf(data, data.length / 2));
                throw new IOException("disk full");
            }
            Files.write(temp, data);
        });
        store.load();
        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));
        assertEquals("a temp file was left behind", List.of(SessionStore.FILE_NAME), filesInDir());
        assertEquals("the temp file is not next to the real one", dir, tempUsed.get().getParent());
        byte[] previous = Files.readAllBytes(file);

        failing.set(true);
        store.put(OTHER_ID, session(NOW, 43L, "Pal", Set.of(111L)));

        assertArrayEquals("a failed write damaged the previous file", previous, Files.readAllBytes(file));
        assertEquals("a failed write left its temp file", List.of(SessionStore.FILE_NAME), filesInDir());
        assertNotNull("a failed write lost the sign-in in memory", store.find(OTHER_ID));

        failing.set(false);
        store.saveIfDirty();
        assertTrue("the failed write was not retried", fileText().contains(sha256Hex(OTHER_ID)));
    }

    @Test
    public void ownerOnlyPermissionsOnPosix() throws IOException
    {
        Assume.assumeTrue("no POSIX permissions here", FileSystems.getDefault().supportedFileAttributeViews().contains("posix"));
        SessionStore store = new SessionStore(file, clock);
        store.load();

        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));
        assertEquals(EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE),
                Files.getPosixFilePermissions(file));

        store.put(OTHER_ID, session(NOW, 43L, "Pal", Set.of(111L)));
        assertEquals(EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE),
                Files.getPosixFilePermissions(file));
    }

    @Test
    public void signOutIsSavedAtOnce() throws Exception
    {
        SessionStore store = new SessionStore(file, clock);
        store.load();
        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));

        assertTrue(store.remove(ID));

        assertFalse(fileText().contains(sha256Hex(ID)));
        assertNull(restarted().find(ID));
        assertFalse("nothing to remove", store.remove(ID));
    }

    @Test
    public void lastUseIsSavedByTheNextSaveIfDirty() throws Exception
    {
        SessionStore before = new SessionStore(file, clock);
        before.load();
        before.put(ID, session(NOW - 20 * DAY, 42L, "Fred", Set.of(111L)));

        // used once now, 20 days after the last use; then the periodic save runs
        SessionStore running = restarted();
        assertNotNull(running.find(ID));
        running.saveIfDirty();
        assertEquals("the touch was not saved", NOW,
                new JSONObject(fileText()).getJSONArray("sessions").getJSONObject(0).getLong("lastUsedMs"));

        // 20 days later: without that touch the session would be 40 days old and gone
        Clock later = Clock.fixed(Instant.ofEpochMilli(NOW + 20 * DAY), ZoneOffset.UTC);
        SessionStore afterRestart = new SessionStore(file, later);
        afterRestart.load();
        assertNotNull("the touch was not saved", afterRestart.find(ID));
    }

    @Test
    public void pruneDropsExpiredSessions() throws Exception
    {
        SessionStore store = new SessionStore(file, clock);
        store.load();
        store.put(ID, session(NOW - 31 * DAY, 42L, "Old", Set.of(111L)));
        store.put(OTHER_ID, session(NOW, 43L, "Recent", Set.of(111L)));

        store.prune();
        store.saveIfDirty();

        assertFalse(fileText().contains(sha256Hex(ID)));
        assertTrue(fileText().contains(sha256Hex(OTHER_ID)));
    }

    @Test
    public void nothingAboutIdsOrHashesIsLogged() throws Exception
    {
        SessionStore store = new SessionStore(file, clock, (temp, data) ->
        {
            throw new IOException("disk full at " + temp);
        });
        store.load();
        store.put(ID, session(NOW, 42L, "Fred", Set.of(111L)));
        store.find(ID);
        store.remove(ID);
        Files.write(file, ("{\"format\":1,\"sessions\":[{\"hash\":\"" + sha256Hex(ID) + "\"}]}")
                .getBytes(StandardCharsets.UTF_8));
        restarted();

        assertFalse("nothing was logged: the test proves nothing", logged.list.isEmpty());
        for (ILoggingEvent event : logged.list)
        {
            String line = event.getFormattedMessage()
                    + (event.getThrowableProxy() == null ? "" : ThrowableProxyUtil.asString(event.getThrowableProxy()));
            assertFalse(line, line.contains(ID));
            assertFalse(line, line.contains(sha256Hex(ID)));
        }
    }

    private List<ILoggingEvent> warnings()
    {
        List<ILoggingEvent> out = new ArrayList<>();
        for (ILoggingEvent event : logged.list)
            if (event.getLevel().isGreaterOrEqual(Level.WARN))
                out.add(event);
        return out;
    }
}

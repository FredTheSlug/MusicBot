/*
 * Copyright 2026 Fred (https://github.com/FredTheSlug)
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

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.OpenOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The web sign-ins, kept in {@code web-sessions.json} so a restart doesn't sign everyone out:
 * {@code {"format":1,"sessions":[{"hash", "discordUserId", "displayName", "discriminator", "avatarUrl",
 * "oauthGuildIds", "lastUsedMs"}]}}, the ids as unsigned decimal strings.
 * <p>
 * A session in the file that isn't whole is skipped and the others kept; a file that can't be read or isn't one of
 * these is set aside as {@code web-sessions.json.bad} (see {@link #load}).
 * <p>
 * A session id is never stored, in the file or in memory: each session is kept under the SHA-256 of its id (see
 * {@link #hash}), and the id a request presents is hashed to look it up. The file is replaced whole (a temp file next
 * to it, then an atomic move) and is readable by its owner only where the file system has POSIX permissions. Nothing
 * here logs an id or a hash.
 * <p>
 * Sign-in and sign-out are saved at once; last-use times are saved by {@link #saveIfDirty} (hourly, and at shutdown).
 */
final class SessionStore
{
    private static final Logger log = LoggerFactory.getLogger(SessionStore.class);
    static final String FILE_NAME = "web-sessions.json";
    /** A session ends 30 days after its last use. */
    static final long SESSION_TTL_MS = TimeUnit.DAYS.toMillis(30);
    private static final int FORMAT = 1;
    /** How far ahead of the bot's clock a saved last use may be (another clock, a little ahead) and still be read. */
    private static final long LAST_USE_AHEAD_MAX_MS = TimeUnit.DAYS.toMillis(1);
    private static final String TEMP_SUFFIX = ".tmp";
    private static final Pattern HASH = Pattern.compile("[0-9a-f]{64}");
    private static final char[] HEX = "0123456789abcdef".toCharArray();
    private static final Set<PosixFilePermission> OWNER_ONLY =
            EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);

    /** Writes the new file's bytes to the temp file; tests stand in one that fails partway. */
    interface TempWriter
    {
        void write(Path temp, byte[] data) throws IOException;
    }

    private final Path file;
    private final Clock clock;
    private final TempWriter writer;
    /** By {@link #hash} of the session id: the same keys as the file's. */
    private final Map<String, AuthSession> sessions = new ConcurrentHashMap<>();
    /** Something changed since the last save: a sign-in, a sign-out, an expiry or a last-use time. */
    private final AtomicBoolean dirty = new AtomicBoolean();
    private final Object writeLock = new Object();
    /**
     * The file couldn't be read, nor moved aside to .bad: nothing is saved until the bot restarts, so it isn't
     * overwritten. Sign-ins still work, in memory.
     */
    private volatile boolean savingOff;

    SessionStore(Path file, Clock clock)
    {
        this(file, clock, SessionStore::writeAndSync);
    }

    SessionStore(Path file, Clock clock, TempWriter writer)
    {
        this.file = file.toAbsolutePath();
        this.clock = clock;
        this.writer = writer;
    }

    /**
     * Reads the file, leaving out the sessions that have expired, after deleting the temp files of saves that never
     * finished. A missing file is no sign-ins.
     * <p>
     * A session in it that isn't whole (a bad hash or id, a field missing, a last use before 1970 or more than a day
     * ahead) is skipped, and the others are kept; one
     * warning gives how many, and nothing of what they hold. A file that can't be read, isn't JSON, or isn't format 1
     * with a sessions array is no sign-ins, with one warning: it is moved aside to {@code web-sessions.json.bad}
     * (replacing an older one), so the next save doesn't overwrite it.
     */
    void load()
    {
        deleteLeftoverTempFiles();
        JSONArray list;
        try
        {
            list = sessionsIn(new String(Files.readAllBytes(file), StandardCharsets.UTF_8));
        }
        catch (NoSuchFileException e)
        {
            return;
        }
        catch (IOException | RuntimeException e)
        {
            // only the exception's type: a parser's message may quote the file
            keepAside(e.getClass().getSimpleName());
            return;
        }
        long now = clock.millis();
        int skipped = 0;
        for (int i = 0; i < list.length(); i++)
        {
            JSONObject o = list.optJSONObject(i); // null when it isn't an object
            AuthSession s;
            try
            {
                s = o == null ? null : parse(o, now);
            }
            catch (RuntimeException notWhole)
            {
                s = null;
            }
            if (s == null)
            {
                skipped++;
                continue;
            }
            if (now - s.lastUsedMs > SESSION_TTL_MS)
                dirty.set(true);
            else
                sessions.put(o.getString("hash"), s);
        }
        if (skipped > 0)
            log.warn("Skipped {} unreadable web sign-in(s) in {}; kept the others", skipped, file);
        log.info("Loaded {} web sign-in(s) from {}", sessions.size(), file);
    }

    /** A new sign-in under this session id; saved at once. */
    void put(String sessionId, AuthSession session)
    {
        sessions.put(hash(sessionId), session);
        dirty.set(true);
        saveIfDirty();
    }

    /**
     * The live session for this id, its last use set to now (saved later, by {@link #saveIfDirty}); null when there is
     * none. An expired one is dropped.
     */
    AuthSession find(String sessionId)
    {
        String key = hash(sessionId);
        long now = clock.millis();
        AuthSession s = sessions.get(key);
        if (s == null)
            return null;
        if (now - s.lastUsedMs <= SESSION_TTL_MS)
        {
            s.lastUsedMs = now;
            dirty.set(true);
            return s;
        }
        if (sessions.remove(key, s))
            dirty.set(true);
        return null;
    }

    /** Signs out this session id; saved at once. False when there was no such session. */
    boolean remove(String sessionId)
    {
        if (sessions.remove(hash(sessionId)) == null)
            return false;
        dirty.set(true);
        saveIfDirty();
        return true;
    }

    /** Drops the sessions that have expired (saved by the next {@link #saveIfDirty}). */
    void prune()
    {
        long now = clock.millis();
        if (sessions.values().removeIf(s -> now - s.lastUsedMs > SESSION_TTL_MS))
            dirty.set(true);
    }

    /**
     * Writes the file when anything changed since the last save; a failed write is tried again by the next call. Does
     * nothing while saving is off (see {@link #keepAside}).
     */
    void saveIfDirty()
    {
        synchronized (writeLock)
        {
            if (savingOff || !dirty.getAndSet(false))
                return;
            if (!write(toJson()))
                dirty.set(true);
        }
    }

    /**
     * The key a session is kept under, in memory and in the file: the lowercase hex SHA-256 of its id. The ids are
     * random UUIDs, 122 random bits each, far too many to guess or to try one by one, so a plain hash is enough: no
     * salt, no slow key-derivation function. The file then holds nothing a browser could present to sign in.
     */
    private static String hash(String sessionId)
    {
        MessageDigest sha256;
        try
        {
            sha256 = MessageDigest.getInstance("SHA-256");
        }
        catch (NoSuchAlgorithmException e)
        {
            throw new IllegalStateException("SHA-256 is missing", e); // every Java runtime has it
        }
        byte[] digest = sha256.digest(sessionId.getBytes(StandardCharsets.UTF_8));
        char[] hex = new char[digest.length * 2];
        for (int i = 0; i < digest.length; i++)
        {
            hex[2 * i] = HEX[(digest[i] >> 4) & 0xf];
            hex[2 * i + 1] = HEX[digest[i] & 0xf];
        }
        return new String(hex);
    }

    /** The file's list of sessions; throws when it isn't JSON, or not format 1 with a sessions array. */
    private static JSONArray sessionsIn(String text)
    {
        JSONObject root = new JSONObject(text);
        if (root.getInt("format") != FORMAT)
            throw new IllegalArgumentException("unknown format");
        return root.getJSONArray("sessions");
    }

    /**
     * One saved session; throws when it isn't whole, or its last use is before 1970 or more than a day ahead of now
     * (a last use in the future would keep the session from ever expiring).
     */
    private static AuthSession parse(JSONObject o, long now)
    {
        if (!HASH.matcher(o.getString("hash")).matches())
            throw new IllegalArgumentException("not a hash");
        long lastUsedMs = o.getLong("lastUsedMs");
        if (lastUsedMs < 0 || lastUsedMs > now + LAST_USE_AHEAD_MAX_MS)
            throw new IllegalArgumentException("last use out of range");
        JSONArray guildList = o.getJSONArray("oauthGuildIds");
        Set<Long> guilds = new HashSet<>();
        for (int g = 0; g < guildList.length(); g++)
            guilds.add(Long.parseUnsignedLong(guildList.getString(g)));
        return new AuthSession(lastUsedMs, Long.parseUnsignedLong(o.getString("discordUserId")),
                o.getString("displayName"), o.getString("discriminator"), o.getString("avatarUrl"), guilds);
    }

    /** A save's temp file is named {@code web-sessions.json.<random>.tmp}. */
    private String tempPrefix()
    {
        return file.getFileName() + ".";
    }

    /**
     * Deletes the temp files of saves that never finished (the bot stopped mid-save); they hold the same as the file
     * did. load() runs before this store's first save, so none of them is a save under way.
     */
    private void deleteLeftoverTempFiles()
    {
        String prefix = tempPrefix();
        int deleted = 0;
        int stuck = 0;
        String firstFailure = null;
        try (DirectoryStream<Path> leftovers = Files.newDirectoryStream(file.getParent(), p ->
        {
            String name = p.getFileName().toString();
            return name.startsWith(prefix) && name.endsWith(TEMP_SUFFIX);
        }))
        {
            for (Path leftover : leftovers)
            {
                // one that can't be deleted doesn't keep the others
                try
                {
                    if (Files.deleteIfExists(leftover))
                        deleted++;
                }
                catch (IOException | RuntimeException e)
                {
                    if (stuck++ == 0)
                        firstFailure = e.toString();
                }
            }
        }
        catch (NoSuchFileException noFolder)
        {
            return;
        }
        catch (IOException | RuntimeException e)
        {
            log.warn("Could not look for the temp files of unfinished saves next to {}: {}", file, e.toString());
        }
        if (stuck > 0)
            log.warn("Could not delete {} temp file(s) of unfinished saves next to {}: {}", stuck, file, firstFailure);
        if (deleted > 0)
            log.info("Deleted {} temp file(s) of unfinished saves next to {}", deleted, file);
    }

    private byte[] toJson()
    {
        JSONArray list = new JSONArray();
        for (Map.Entry<String, AuthSession> e : sessions.entrySet())
        {
            AuthSession s = e.getValue();
            JSONArray guilds = new JSONArray();
            for (long g : s.oauthGuildIds)
                guilds.put(Long.toUnsignedString(g));
            // org.json leaves out a null value, and load() wants every field
            list.put(new JSONObject()
                    .put("hash", e.getKey())
                    .put("discordUserId", Long.toUnsignedString(s.discordUserId))
                    .put("displayName", s.displayName == null ? "" : s.displayName)
                    .put("discriminator", s.discriminator == null ? "" : s.discriminator)
                    .put("avatarUrl", s.avatarUrl)
                    .put("oauthGuildIds", guilds)
                    .put("lastUsedMs", s.lastUsedMs));
        }
        return new JSONObject().put("format", FORMAT).put("sessions", list).toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * Replaces the file whole: the new content goes to a temp file in the same folder (created owner-only where there
     * are POSIX permissions, so it is never readable by others, not even before the move), then moves over the file
     * in one step. On any failure the old file is left as it was and the temp file is deleted.
     */
    private boolean write(byte[] data)
    {
        Path dir = file.getParent();
        Path temp = null;
        try
        {
            if (dir.getFileSystem().supportedFileAttributeViews().contains("posix"))
                temp = Files.createTempFile(dir, tempPrefix(), TEMP_SUFFIX, PosixFilePermissions.asFileAttribute(OWNER_ONLY));
            else
                temp = Files.createTempFile(dir, tempPrefix(), TEMP_SUFFIX);
            writer.write(temp, data);
            Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            return true;
        }
        catch (IOException | RuntimeException e)
        {
            // a sign-in still works when the file can't be written; the save is tried again later
            log.warn("Could not save the web sign-ins to {}: {}", file, e.toString());
            return false;
        }
        finally
        {
            if (temp != null)
            {
                try
                {
                    Files.deleteIfExists(temp); // already gone after the move
                }
                catch (IOException ignored)
                {
                }
            }
        }
    }

    /**
     * How {@link #writeAndSync} opens the temp file that createTempFile just made (with O_EXCL): never through a
     * symlink, should one be put in its place meanwhile (the write would truncate whatever it points to), and never
     * making a file of its own.
     */
    static final Set<OpenOption> TEMP_WRITE_OPTIONS =
            Set.of(StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING, LinkOption.NOFOLLOW_LINKS);

    /** Writes the bytes and flushes them to the disk before the move, so the move never publishes a half-written file. */
    static void writeAndSync(Path temp, byte[] data) throws IOException
    {
        try (FileChannel channel = FileChannel.open(temp, TEMP_WRITE_OPTIONS))
        {
            ByteBuffer buffer = ByteBuffer.wrap(data);
            while (buffer.hasRemaining())
                channel.write(buffer);
            channel.force(true);
        }
    }

    /**
     * Moves the unreadable file aside to .bad. When that fails too, saving is turned off until the bot restarts, so the
     * next save doesn't overwrite the file: sign-ins then last until the restart only.
     */
    private void keepAside(String why)
    {
        Path bad = file.resolveSibling(file.getFileName() + ".bad");
        try
        {
            Files.move(file, bad, StandardCopyOption.REPLACE_EXISTING);
            log.warn("Could not read {} ({}): starting with no saved web sign-ins; the file is kept as {}",
                    file, why, bad.getFileName());
        }
        catch (IOException | RuntimeException e)
        {
            savingOff = true;
            log.warn("Could not read {} ({}): starting with no saved web sign-ins; could not keep it as {} either ({}),"
                    + " so no sign-in is saved until the bot restarts, and the file is left as it is",
                    file, why, bad.getFileName(), e.toString());
        }
    }
}

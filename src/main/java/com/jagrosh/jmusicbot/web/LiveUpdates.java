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

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Predicate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The panels' live updates (the {@code /ws} WebSockets): sends the bot's messages to them, and writes the log lines
 * about them.
 * <p>
 * A panel a message can't be delivered to is dropped: logged, taken out of both maps and its connection closed (1011),
 * so the page sees the close and reconnects. Left open, the socket would go on answering Jetty's pings, and the page
 * would never learn that it no longer hears anything.
 *
 * @param <C> a connection (a {@code WsContext}; a plain name in the tests)
 */
final class LiveUpdates<C>
{
    static final int DELIVERY_FAILED = 1011;
    static final String DELIVERY_FAILED_REASON = "Delivery failed";
    static final String ANONYMOUS = "anonymous";
    /** Longest bit of outside text (a name, a close reason, an error) a log line takes. */
    private static final int LOG_TEXT_MAX = 200;

    private static final Logger log = LoggerFactory.getLogger(LiveUpdates.class);

    /** Sends the message to one connection, which watches guildId. */
    @FunctionalInterface
    interface Send<C>
    {
        void send(C client, String guildId) throws Exception;
    }

    /** Closes one connection. */
    @FunctionalInterface
    interface Close<C>
    {
        void close(C client, int code, String reason) throws Exception;
    }

    private final Map<C, String> clients;
    private final Map<C, ?> sessions;
    private final Function<C, String> who;
    private final Close<C> close;

    /**
     * @param clients connection -> the server it watches; only these are sent to
     * @param sessions connection -> its login; a dropped connection leaves it too
     * @param who the name a connection goes by in the log (see {@link #who(String)})
     */
    LiveUpdates(Map<C, String> clients, Map<C, ?> sessions, Function<C, String> who, Close<C> close)
    {
        this.clients = clients;
        this.sessions = sessions;
        this.who = who;
        this.close = close;
    }

    /**
     * Sends to every connection whose server passes {@code watches}. One whose send throws is dropped (see the class);
     * the others still get the message, and nothing else is touched.
     */
    void deliver(Predicate<String> watches, Send<C> send)
    {
        List<Runnable> drops = new ArrayList<>();
        clients.forEach((client, guildId) ->
        {
            if (!watches.test(guildId))
                return;
            try
            {
                send.send(client, guildId);
            }
            catch (Exception e)
            {
                drops.add(() -> drop(client, guildId, e));
            }
        });
        drops.forEach(Runnable::run);
    }

    private void drop(C client, String guildId, Exception cause)
    {
        String name = who.apply(client);
        // already gone: it closed meanwhile (its close took it out), or another delivery dropped it first
        if (clients.remove(client) == null)
            return;
        sessions.remove(client);
        log.warn("Live updates: delivery to {} (server {}) failed, closing the connection: {}", name, server(guildId),
                describe(cause));
        try
        {
            close.close(client, DELIVERY_FAILED, DELIVERY_FAILED_REASON);
        }
        catch (Exception e)
        {
            log.debug("Live updates: closing the connection of {} failed too: {}", name, describe(e));
        }
    }

    /** A panel connected; guildId is the server it watches (null: none). */
    static void connected(String who, String guildId)
    {
        log.info("Live updates: connected: {}, server {}", who, server(guildId));
    }

    /** A connection closed, with the code and reason of the close (either side's). */
    static void closed(String who, String guildId, int code, String reason)
    {
        String why = forLog(reason);
        if (why.isBlank())
            log.info("Live updates: closed: {}, server {}, code {}", who, server(guildId), code);
        else
            log.info("Live updates: closed: {}, server {}, code {} ({})", who, server(guildId), code, why);
    }

    /** A connection without a valid login was turned away (closed with 4401). */
    static void refused()
    {
        log.info("Live updates: closed: authentication required");
    }

    /** The name a connection goes by in the log: the login's display name, or "anonymous". */
    static String who(String displayName)
    {
        String name = forLog(displayName);
        return name.isBlank() ? ANONYMOUS : name;
    }

    /**
     * Outside text made safe for a log line: line breaks, other control characters and invisible format characters
     * (direction marks among them) become '?', so the text can't start a line of its own or read differently from
     * what it is; and it is cut short past {@value #LOG_TEXT_MAX} characters. Null is "".
     */
    static String forLog(String text)
    {
        if (text == null)
            return "";
        StringBuilder out = new StringBuilder(Math.min(text.length(), LOG_TEXT_MAX + 3));
        for (int i = 0; i < text.length(); i++)
        {
            if (out.length() >= LOG_TEXT_MAX)
                return out.append("...").toString();
            char c = text.charAt(i);
            int type = Character.getType(c);
            boolean hidden = type == Character.CONTROL || type == Character.FORMAT
                    || type == Character.LINE_SEPARATOR || type == Character.PARAGRAPH_SEPARATOR;
            out.append(hidden ? '?' : c);
        }
        return out.toString();
    }

    private static String server(String guildId)
    {
        return guildId == null ? "none" : forLog(guildId);
    }

    /** The exception's class and message, never its stack: the lines are about the connection. */
    private static String describe(Exception e)
    {
        String message = e.getMessage();
        return e.getClass().getName() + (message == null || message.isBlank() ? "" : ": " + forLog(message));
    }
}

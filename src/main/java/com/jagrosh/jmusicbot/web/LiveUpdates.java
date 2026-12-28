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

import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Predicate;
import org.eclipse.jetty.websocket.api.Session;
import org.eclipse.jetty.websocket.api.WriteCallback;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The panels' live updates (the {@code /ws} WebSockets): sends the bot's messages to them, and writes the log lines
 * about them.
 * <p>
 * Sends don't wait: the message is queued and the write finishes later (see {@link #sendText}), so a half-dead panel
 * can't hold up the thread that broadcasts (the player's, often) or the panels after it.
 * <p>
 * A panel a message can't be delivered to (its send throws, or its write fails later) is dropped: logged, taken out of
 * both maps and its connection closed (1011), so the page sees the close and reconnects. Left open, the socket would go
 * on answering Jetty's pings, and the page would never learn that it no longer hears anything.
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

    /**
     * Starts sending the message to one connection, which watches guildId, without waiting for the write. A write that
     * fails later is handed to {@code failed} (on whatever thread finds out); a send that can't even start may throw.
     */
    @FunctionalInterface
    interface Send<C>
    {
        void send(C client, String guildId, Consumer<Throwable> failed) throws Exception;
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
     * @param clients connection -> the server it watches; only these are sent to. A concurrent map: connections leave
     *                it from other threads (a close, a failed write), also while a delivery goes through it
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
     * Starts the message on its way to every connection whose server passes {@code watches}, and returns without
     * waiting for any write. One whose send throws, or whose write fails later, is dropped (see the class), once
     * however many of its messages fail; the others still get the message, and nothing else is touched.
     */
    void deliver(Predicate<String> watches, Send<C> send)
    {
        clients.forEach((client, guildId) ->
        {
            if (watches.test(guildId))
                sendOne(client, guildId, send);
        });
    }

    /**
     * Starts one message to one connection (the answer to its ping) without waiting, as {@link #deliver} does: a send
     * that throws, or a write that fails later, drops the connection the same way, once, whatever else of its fails too.
     * A connection that watches no server is not one deliver sends to either; a failure there is left to Jetty, whose
     * pings close a dead connection.
     */
    void reply(C client, Send<C> send)
    {
        sendOne(client, clients.get(client), send);
    }

    private void sendOne(C client, String guildId, Send<C> send)
    {
        try
        {
            send.send(client, guildId, cause -> drop(client, guildId, cause));
        }
        catch (Exception e)
        {
            drop(client, guildId, e);
        }
    }

    /**
     * Sends text over a Jetty session without waiting: Jetty queues it and writes it in order, and {@code failed} hears
     * if the write fails (a success needs nothing). Never the blocking {@code sendString(text)}, which holds the caller
     * until the client takes the message, or until Jetty gives up on it.
     */
    static void sendText(Session session, String text, Consumer<Throwable> failed)
    {
        session.getRemote().sendString(text, new WriteCallback()
        {
            @Override
            public void writeFailed(Throwable cause)
            {
                failed.accept(cause);
            }
        });
    }

    private void drop(C client, String guildId, Throwable cause)
    {
        String name = who.apply(client);
        // already gone: it closed meanwhile (its close took it out), or an earlier failure dropped it first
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

    /**
     * A connection without a valid login was turned away (closed with 4401). DEBUG: a signed-out page may try again
     * now and then, which is no news.
     */
    static void refused()
    {
        log.debug("Live updates: closed: authentication required");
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
    private static String describe(Throwable e)
    {
        String message = e.getMessage();
        return e.getClass().getName() + (message == null || message.isBlank() ? "" : ": " + forLog(message));
    }
}

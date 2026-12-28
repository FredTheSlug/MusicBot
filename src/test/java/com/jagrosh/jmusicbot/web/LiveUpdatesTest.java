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
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.slf4j.LoggerFactory;
import static org.junit.Assert.*;

/**
 * The panels' live updates (/ws): a panel the bot can't deliver to is closed and forgotten, so it reconnects, and the
 * others still hear the message. Plain names stand in for the sockets.
 */
public class LiveUpdatesTest
{
    /** socket -> the server it watches */
    private final Map<String, String> clients = new ConcurrentHashMap<>();
    /** socket -> its login (a name here) */
    private final Map<String, String> sessions = new ConcurrentHashMap<>();
    /** socket -> what it was sent */
    private final Map<String, List<String>> received = new LinkedHashMap<>();
    /** "socket code reason", in order */
    private final List<String> closed = new ArrayList<>();
    private LiveUpdates<String> live;

    private ch.qos.logback.classic.Logger logger;
    private ListAppender<ILoggingEvent> log;
    private boolean additive;

    @Before
    public void setUp()
    {
        clients.put("alice", "100");
        clients.put("bob", "100");
        clients.put("carol", "100");
        clients.put("dave", "200");
        sessions.put("alice", "Alice");
        sessions.put("bob", "Bob");
        sessions.put("dave", "Dave");
        // carol is not logged in (web login off)
        live = new LiveUpdates<>(clients, sessions, socket -> LiveUpdates.who(sessions.get(socket)),
                (socket, code, reason) -> closed.add(socket + " " + code + " " + reason));

        logger = (ch.qos.logback.classic.Logger) LoggerFactory.getLogger(LiveUpdates.class);
        log = new ListAppender<>();
        log.setContext(logger.getLoggerContext());
        log.start();
        additive = logger.isAdditive();
        logger.setAdditive(false);
        logger.addAppender(log);
    }

    @After
    public void tearDown()
    {
        logger.detachAppender(log);
        logger.setAdditive(additive);
    }

    /** Sends like a socket would; the names in broken throw instead, as a socket the bot can't reach does. */
    private LiveUpdates.Send<String> sender(String text, String... broken)
    {
        List<String> fails = List.of(broken);
        return (socket, guildId) ->
        {
            if (fails.contains(socket))
                throw new IOException("Broken pipe");
            received.computeIfAbsent(socket, k -> new ArrayList<>()).add(text + "@" + guildId);
        };
    }

    private List<String> lines(Level level)
    {
        return log.list.stream().filter(e -> e.getLevel() == level).map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.toList());
    }

    @Test
    public void aSocketTheBotCannotReachIsClosedAndForgotten()
    {
        live.deliver("100"::equals, sender("player", "bob"));

        assertEquals(List.of("bob 1011 Delivery failed"), closed);
        assertFalse("no more updates go to it", clients.containsKey("bob"));
        assertFalse("its login is let go of with it", sessions.containsKey("bob"));
        assertEquals(List.of("Live updates: delivery to Bob (server 100) failed, closing the connection: "
                + "java.io.IOException: Broken pipe"), lines(Level.WARN));
    }

    @Test
    public void theOthersStillGetTheMessageAndNothingElseIsTouched()
    {
        live.deliver("100"::equals, sender("player", "bob"));

        assertEquals(List.of("player@100"), received.get("alice"));
        assertEquals(List.of("player@100"), received.get("carol"));
        assertNull("another server's panel hears nothing of this one", received.get("dave"));
        assertEquals(Map.of("alice", "100", "carol", "100", "dave", "200"), clients);
        assertEquals(Map.of("alice", "Alice", "dave", "Dave"), sessions);
    }

    @Test
    public void aMessageForEveryServerReachesEveryoneWithTheirOwnServer()
    {
        live.deliver(guildId -> true, sender("playlists", "dave"));

        assertEquals(List.of("playlists@100"), received.get("alice"));
        assertEquals(List.of("playlists@100"), received.get("bob"));
        assertEquals(List.of("playlists@100"), received.get("carol"));
        assertEquals(List.of("dave 1011 Delivery failed"), closed);
        assertEquals(Map.of("alice", "100", "bob", "100", "carol", "100"), clients);
        assertEquals(Map.of("alice", "Alice", "bob", "Bob"), sessions);
    }

    @Test
    public void whenAllIsWellNobodyIsClosed()
    {
        live.deliver("100"::equals, sender("queue"));
        live.deliver("200"::equals, sender("queue"));

        assertEquals(List.of(), closed);
        assertEquals(List.of("queue@200"), received.get("dave"));
        assertEquals(4, clients.size());
        assertEquals(List.of(), lines(Level.WARN));
    }

    @Test
    public void aCloseThatFailsTooIsSwallowed()
    {
        LiveUpdates<String> stubborn = new LiveUpdates<>(clients, sessions, socket -> LiveUpdates.who(sessions.get(socket)),
                (socket, code, reason) ->
                {
                    closed.add(socket + " " + code + " " + reason);
                    throw new IllegalStateException("already closed");
                });

        stubborn.deliver("100"::equals, sender("player", "alice", "carol"));

        assertEquals(List.of("alice 1011 Delivery failed", "carol 1011 Delivery failed"),
                closed.stream().sorted().collect(Collectors.toList()));
        assertEquals(Map.of("bob", "100", "dave", "200"), clients);
        assertEquals(List.of("player@100"), received.get("bob"));
        assertEquals("anonymous when there is no login", 1,
                lines(Level.WARN).stream().filter(line -> line.contains("delivery to anonymous (server 100)")).count());
    }

    @Test
    public void aSocketThatClosedMeanwhileIsNotClosedAgain()
    {
        // the socket closed while the message was on its way: its close already took it out of the maps
        live.deliver("100"::equals, (socket, guildId) ->
        {
            if ("bob".equals(socket))
            {
                clients.remove("bob");
                sessions.remove("bob");
                throw new IOException("Closed");
            }
        });

        assertEquals(List.of(), closed);
        assertEquals(List.of(), lines(Level.WARN));
    }

    @Test
    public void connectsAndClosesAreLoggedWithWhoAndWhichServer()
    {
        LiveUpdates.connected("Fred", "100");
        LiveUpdates.connected(LiveUpdates.who(null), null);
        LiveUpdates.closed("Fred", "100", 1001, "");
        LiveUpdates.closed("Fred", "100", 1011, "Delivery failed");
        LiveUpdates.closed(LiveUpdates.who(null), null, 1006, null);
        LiveUpdates.refused();

        assertEquals(List.of(
                "Live updates: connected: Fred, server 100",
                "Live updates: connected: anonymous, server none",
                "Live updates: closed: Fred, server 100, code 1001",
                "Live updates: closed: Fred, server 100, code 1011 (Delivery failed)",
                "Live updates: closed: anonymous, server none, code 1006",
                "Live updates: closed: authentication required"), lines(Level.INFO));
    }

    @Test
    public void whoIsTheDisplayNameOrAnonymous()
    {
        assertEquals("Fred", LiveUpdates.who("Fred"));
        assertEquals("anonymous", LiveUpdates.who(null));
        assertEquals("anonymous", LiveUpdates.who("  "));
    }

    @Test
    public void textFromOutsideCannotForgeOrBendALogLine()
    {
        // a display name or a close reason is the client's own text: no new lines, no direction marks, not too long
        String newline = String.valueOf((char) 10);
        String rlo = String.valueOf((char) 0x202E);
        assertEquals("Fred?[INFO] fake", LiveUpdates.forLog("Fred" + newline + "[INFO] fake"));
        assertEquals("a?b", LiveUpdates.forLog("a" + rlo + "b"));
        assertEquals("", LiveUpdates.forLog(null));
        String longText = "x".repeat(500);
        assertTrue(LiveUpdates.forLog(longText).length() <= 203);
        assertTrue(LiveUpdates.forLog(longText).endsWith("..."));
        LiveUpdates.closed("Fred", "100", 1000, "bye" + newline + "[WARN] fake");
        assertEquals(List.of("Live updates: closed: Fred, server 100, code 1000 (bye?[WARN] fake)"), lines(Level.INFO));
    }
}

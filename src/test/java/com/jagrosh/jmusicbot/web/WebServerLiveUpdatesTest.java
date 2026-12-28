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
import ch.qos.logback.core.read.ListAppender;
import io.javalin.websocket.WsMessageContext;
import java.io.IOException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.eclipse.jetty.websocket.api.Session;
import org.eclipse.jetty.websocket.api.WriteCallback;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.slf4j.LoggerFactory;
import static org.junit.Assert.*;

/**
 * The web server's own sends on the live-update sockets: the answer to a panel's ping, and the messages for every
 * server. Neither waits on a socket, and only a socket that can't be written to is closed. Fake Jetty sessions stand in
 * for the panels (see {@link LiveUpdatesTest#fakeSession}).
 */
public class WebServerLiveUpdatesTest
{
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private WebServer web;
    private final List<String> aliceCalls = new ArrayList<>();
    private final List<WriteCallback> aliceWrites = new ArrayList<>();
    private Session alice;
    private final List<String> daveCalls = new ArrayList<>();
    private final List<WriteCallback> daveWrites = new ArrayList<>();
    private Session dave;

    private Logger webLog;
    private ListAppender<ILoggingEvent> logged;

    @Before
    public void twoPanels() throws Exception
    {
        web = new WebServer(null, new SessionStore(tmp.newFolder("bot").toPath().resolve(SessionStore.FILE_NAME),
                Clock.systemUTC()));
        alice = LiveUpdatesTest.fakeSession(aliceCalls, aliceWrites);
        dave = LiveUpdatesTest.fakeSession(daveCalls, daveWrites);
        // as a connect with ?guild= leaves them
        web.wsClients.put(new WsMessageContext("alice", alice, ""), "100");
        web.wsClients.put(new WsMessageContext("dave", dave, ""), "200");

        webLog = (Logger) LoggerFactory.getLogger(WebServer.class);
        logged = new ListAppender<>();
        logged.start();
        webLog.addAppender(logged);
    }

    @After
    public void tearDown()
    {
        webLog.detachAppender(logged);
    }

    private List<String> warnings()
    {
        return logged.list.stream().filter(e -> e.getLevel() == Level.WARN).map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.toList());
    }

    @Test
    public void aPingIsAnsweredWithoutWaiting()
    {
        web.onWsMessage(new WsMessageContext("alice", alice, "ping"));

        // Jetty's sendString(text, WriteCallback), which returns at once; never the blocking sendString(text)
        assertEquals(List.of("sendString/2 pong"), aliceCalls);
        aliceWrites.get(0).writeSuccess();
        assertEquals(2, web.wsClients.size());
    }

    @Test
    public void aPongThatCannotBeWrittenClosesTheSocketOnce()
    {
        web.onWsMessage(new WsMessageContext("alice", alice, "ping"));
        web.onWsMessage(new WsMessageContext("alice", alice, "ping"));

        aliceWrites.get(0).writeFailed(new IOException("Connection reset"));
        aliceWrites.get(1).writeFailed(new IOException("Connection reset"));

        assertEquals(List.of("sendString/2 pong", "sendString/2 pong", "close 1011 Delivery failed"), aliceCalls);
        assertEquals("the other panel is left alone", List.of(), daveCalls);
        assertEquals(List.of("dave"), web.wsClients.keySet().stream().map(WsMessageContext.class::cast)
                .map(c -> c.sessionId()).collect(Collectors.toList()));
    }

    @Test
    public void aMessageForEveryServerGoesToEachPanelWithItsOwnServer()
    {
        Map<String, Object> data = Map.of("count", 3);

        web.broadcastAll("playlists", data);

        assertEquals(List.of("sendString/2 " + WebServer.broadcastMessage("playlists", "100", data)), aliceCalls);
        assertEquals(List.of("sendString/2 " + WebServer.broadcastMessage("playlists", "200", data)), daveCalls);
    }

    @Test
    public void aMessageThatFailsToBuildClosesNobody()
    {
        // JSON has no NaN: the message can't be written out
        Map<String, Object> data = Map.of("volume", Double.NaN);

        web.broadcastAll("playlists", data);

        assertEquals("a panel was closed for the bot's own mistake", List.of(), aliceCalls);
        assertEquals("a panel was closed for the bot's own mistake", List.of(), daveCalls);
        assertEquals(2, web.wsClients.size());
        assertEquals("the failure was not logged", 1, warnings().size());
    }
}

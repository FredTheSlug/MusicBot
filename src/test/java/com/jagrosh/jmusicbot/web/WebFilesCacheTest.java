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
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import static org.junit.Assert.*;

/**
 * The panel's files at /web, served by the web server's own static-files setup: the font files (web/fonts/) are kept by
 * the browser for a week, so a page load doesn't ask for them again and flash the fallback font; everything else,
 * fonts.css included, is checked on every load, so a new panel or a new font is seen at once.
 */
public class WebFilesCacheTest
{
    private static final String NO_CACHE = "no-cache, must-revalidate, max-age=0";
    private static final String A_WEEK = "public, max-age=604800";

    private final HttpClient http = HttpClient.newHttpClient();
    private Javalin app;

    @Before
    public void startServer()
    {
        app = Javalin.create(WebServer::serveWebFiles).start("127.0.0.1", 0);
    }

    @After
    public void stopServer()
    {
        app.stop();
    }

    private HttpResponse<byte[]> get(String path) throws Exception
    {
        return http.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + app.port() + path)).build(),
                HttpResponse.BodyHandlers.ofByteArray());
    }

    @Test
    public void fontsAreKeptForAWeek() throws Exception
    {
        HttpResponse<byte[]> font = get("/web/fonts/inter/inter-latin-normalvar.woff2");
        assertEquals(200, font.statusCode());
        assertEquals(A_WEEK, font.headers().firstValue("Cache-Control").orElse(null));
        assertEquals("font/woff2", font.headers().firstValue("Content-Type").orElse(null));
        assertEquals("wOF2", new String(font.body(), 0, 4, StandardCharsets.ISO_8859_1));

    }

    /* fonts.css names the font files: a release that adds or renames a font must reach returning browsers at once. */
    @Test
    public void theFontsStylesheetIsCheckedOnEveryLoad() throws Exception
    {
        HttpResponse<byte[]> css = get("/web/fonts/fonts.css");
        assertEquals(200, css.statusCode());
        assertEquals(NO_CACHE, css.headers().firstValue("Cache-Control").orElse(null));
        assertTrue(css.headers().firstValue("Content-Type").orElse("").startsWith("text/css"));
        assertTrue(new String(css.body(), StandardCharsets.UTF_8).contains("@font-face"));
    }

    @Test
    public void thePanelIsCheckedOnEveryLoad() throws Exception
    {
        for(String path : new String[]{"/web/index.html", "/web/theme-apply.js", "/web/mini-preview.html"})
        {
            HttpResponse<byte[]> page = get(path);
            assertEquals(path, 200, page.statusCode());
            assertEquals(path, NO_CACHE, page.headers().firstValue("Cache-Control").orElse(null));
        }
    }

    @Test
    public void aMissingFontIsNotFound() throws Exception
    {
        assertEquals(404, get("/web/fonts/inter/nope.woff2").statusCode());
    }
}

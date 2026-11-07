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
package com.jagrosh.jmusicbot.audio;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.junit.Assert.*;

public class SpotifyResolverTest
{
    private static String page(String name, int songs)
    {
        StringBuilder rows = new StringBuilder();
        for (int i = 0; i < songs; i++)
            rows.append(i == 0 ? "" : ",").append("{\"title\":\"Song ").append(i).append("\",\"subtitle\":\"Artist\",\"duration\":1000,\"entityType\":\"track\"}");
        return "<script id=\"__NEXT_DATA__\" type=\"application/json\">{\"props\":{\"pageProps\":{\"state\":{\"data\":{\"entity\":"
                + "{\"name\":\"" + name + "\",\"trackList\":[" + rows + "]}}}}}}</script>";
    }

    /** A resolver whose embed pages come from {@code pages} (url to answer); credentials are fake, so any Web API call would fail. */
    private static SpotifyResolver resolver(List<String> asked, int status, String body)
    {
        return new SpotifyResolver("fake-id", "fake-secret", 100, url ->
        {
            asked.add(url);
            return CompletableFuture.completedFuture(new SpotifyResolver.EmbedPage(status, body));
        });
    }

    @Test
    public void playlistLinksAreReadFromTheEmbedPlayer() throws Exception
    {
        List<String> asked = new ArrayList<>();
        SpotifyResolveResult r = resolver(asked, 200, page("Body", 2))
                .resolve("https://open.spotify.com/playlist/1Sf3tTAGYgJZRFFXaQ7HuM?si=d495bf1287c243a5").get();
        assertTrue(r.getError(), r.isSuccess());
        assertEquals(Arrays.asList("Artist - Song 0", "Artist - Song 1"), r.searchQueries());
        assertEquals("Body", r.getCollectionTitle());
        assertEquals(Arrays.asList("https://open.spotify.com/embed/playlist/1Sf3tTAGYgJZRFFXaQ7HuM"), asked);
    }

    @Test
    public void aFullPlaylistSaysOnlyTheFirstHundredCame() throws Exception
    {
        SpotifyResolveResult r = resolver(new ArrayList<>(), 200, page("All Out 2000s", 100))
                .resolve("spotify:playlist:37i9dQZF1DX4o1oenSJRJd").get();
        assertEquals(100, r.searchQueries().size());
        assertEquals("All Out 2000s (first 100 songs)", r.getCollectionTitle());
    }

    @Test
    public void aPrivateOrMissingPlaylistSaysSo() throws Exception
    {
        SpotifyResolveResult r = resolver(new ArrayList<>(), 404, "Not found")
                .resolve("https://open.spotify.com/playlist/0000000000000000000000").get();
        assertFalse(r.isSuccess());
        assertEquals("That Spotify playlist is private, deleted, or doesn't exist.", r.getError());
    }

    @Test
    public void spotifysNotFoundPageSaysPrivateOrMissing() throws Exception
    {
        String notFound = "<script id=\"__NEXT_DATA__\" type=\"application/json\">{\"props\":{\"pageProps\":{\"status\":404}}}</script>";
        assertEquals("That Spotify playlist is private, deleted, or doesn't exist.", resolver(new ArrayList<>(), 200, notFound)
                .resolve("https://open.spotify.com/playlist/0000000000000000000000").get().getError());
        assertEquals("That Spotify artist couldn't be found.", resolver(new ArrayList<>(), 200, notFound)
                .resolve("https://open.spotify.com/artist/0000000000000000000000").get().getError());
    }

    @Test
    public void anEmptyPlaylistSaysSo() throws Exception
    {
        SpotifyResolveResult r = resolver(new ArrayList<>(), 200, page("Nothing yet", 0))
                .resolve("https://open.spotify.com/playlist/1Sf3tTAGYgJZRFFXaQ7HuM").get();
        assertEquals("No playable tracks found in that Spotify playlist.", r.getError());
    }

    @Test
    public void artistLinksPlayTheirTopTracksFromTheEmbedPlayer() throws Exception
    {
        List<String> asked = new ArrayList<>();
        SpotifyResolveResult r = resolver(asked, 200, page("Pitbull", 3))
                .resolve("https://open.spotify.com/artist/0TnOYISbd1XYRBk9myaseg").get();
        assertTrue(r.getError(), r.isSuccess());
        assertEquals(3, r.searchQueries().size());
        assertEquals("Pitbull top tracks", r.getCollectionTitle());
        assertEquals(Arrays.asList("https://open.spotify.com/embed/artist/0TnOYISbd1XYRBk9myaseg"), asked);
    }

    @Test
    public void anUnreadablePageAndOtherErrorsAreClear() throws Exception
    {
        assertEquals(SpotifyEmbed.UNREADABLE, resolver(new ArrayList<>(), 200, "<html>maintenance</html>")
                .resolve("https://open.spotify.com/playlist/1Sf3tTAGYgJZRFFXaQ7HuM").get().getError());
        assertEquals("Spotify didn't answer (HTTP 503). Try again in a moment.", resolver(new ArrayList<>(), 503, "")
                .resolve("https://open.spotify.com/playlist/1Sf3tTAGYgJZRFFXaQ7HuM").get().getError());
    }
}

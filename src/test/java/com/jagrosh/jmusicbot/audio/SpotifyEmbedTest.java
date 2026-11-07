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

import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.*;

public class SpotifyEmbedTest
{
    /** The shape of Spotify's embed page: the list lives in Next.js's __NEXT_DATA__ script, as the real page has it. */
    private static String page(String name, String trackListJson)
    {
        return "<!DOCTYPE html><html><head><title>Spotify</title></head><body><div id=\"__next\"></div>"
                + "<script id=\"__NEXT_DATA__\" type=\"application/json\">"
                + "{\"props\":{\"pageProps\":{\"state\":{\"data\":{\"entity\":{\"type\":\"playlist\",\"name\":\"" + name + "\","
                + "\"trackList\":" + trackListJson + "}}}}},\"page\":\"/embed/[type]/[id]\"}"
                + "</script></body></html>";
    }

    private static String track(String title, String subtitle, long durationMs)
    {
        return "{\"uri\":\"spotify:track:x\",\"title\":\"" + title + "\",\"subtitle\":\"" + subtitle + "\",\"duration\":" + durationMs
                + ",\"entityType\":\"track\",\"isPlayable\":true}";
    }

    @Test
    public void readsTheNameAndEverySongOfAPlaylist()
    {
        SpotifyEmbed.Listing listing = SpotifyEmbed.parse(page("Body", "["
                + track("Body", "Don Toliver", 155753) + ","
                + track("OK (feat. Don Toliver)", "Kanye West, Ye, Don Toliver", 158193) + "]"));
        assertEquals("Body", listing.name);
        assertEquals(2, listing.items.size());
        assertEquals("OK (feat. Don Toliver)", listing.items.get(1).title);
        assertEquals("Kanye West, Ye, Don Toliver", listing.items.get(1).artists);
        assertEquals(158193L, listing.items.get(1).durationMs);
    }

    @Test
    public void songsBecomeArtistDashTitleSearches()
    {
        SpotifyEmbed.Listing listing = SpotifyEmbed.parse(page("Mix", "["
                + track("Body", "Don Toliver", 1) + ","
                + track("Untitled", "", 1) + "]"));
        assertEquals(Arrays.asList("Don Toliver - Body", "Untitled"), SpotifyEmbed.queries(listing, 100));
    }

    @Test
    public void episodesAndNamelessRowsAreLeftOut()
    {
        SpotifyEmbed.Listing listing = SpotifyEmbed.parse(page("Mix", "["
                + "{\"title\":\"A podcast\",\"subtitle\":\"Show\",\"duration\":1,\"entityType\":\"episode\"},"
                + track("", "Nobody", 1) + ","
                + track("Timber", "Pitbull, Kesha", 204134) + "]"));
        assertEquals(Arrays.asList("Pitbull, Kesha - Timber"), SpotifyEmbed.queries(listing, 100));
    }

    @Test
    public void theBotsOwnLimitStillApplies()
    {
        StringBuilder rows = new StringBuilder("[");
        for (int i = 0; i < 5; i++)
            rows.append(i == 0 ? "" : ",").append(track("Song " + i, "Artist", 1));
        List<String> queries = SpotifyEmbed.queries(SpotifyEmbed.parse(page("Five", rows + "]")), 3);
        assertEquals(Arrays.asList("Artist - Song 0", "Artist - Song 1", "Artist - Song 2"), queries);
    }

    @Test
    public void escapedCharactersInNamesComeOutPlain()
    {
        SpotifyEmbed.Listing listing = SpotifyEmbed.parse(page("Caf\\u00e9 \\u003c3", "[" + track("Ni\\u00f1o", "Beyonc\\u00e9", 1) + "]"));
        assertEquals("Caf\u00e9 <3", listing.name);
        assertEquals("Beyonc\u00e9 - Ni\u00f1o", SpotifyEmbed.queries(listing, 10).get(0));
    }

    @Test
    public void aPageWithoutTheListIsAClearError()
    {
        try
        {
            SpotifyEmbed.parse("<html><body>Something went wrong</body></html>");
            fail("expected an error");
        }
        catch (IllegalStateException e)
        {
            assertEquals(SpotifyEmbed.UNREADABLE, e.getMessage());
        }
        try
        {
            SpotifyEmbed.parse("<script id=\"__NEXT_DATA__\" type=\"application/json\">{\"props\":{}}</script>");
            fail("expected an error");
        }
        catch (IllegalStateException e)
        {
            assertEquals(SpotifyEmbed.UNREADABLE, e.getMessage());
        }
    }

    @Test
    public void spotifysNotFoundPageIsNotFound()
    {
        // A private, deleted or mistyped playlist gets HTTP 200 and a page whose data says status 404.
        String notFound = "<script id=\"__NEXT_DATA__\" type=\"application/json\">{\"props\":{\"pageProps\":{\"status\":404,"
                + "\"title\":\"Page not found\"}},\"page\":\"/embed/[type]/[id]\"}</script>";
        try
        {
            SpotifyEmbed.parse(notFound);
            fail("expected not found");
        }
        catch (SpotifyEmbed.NotFound expected)
        {
            // the resolver words it for the link type
        }
    }

    @Test
    public void nonBreakingSpacesBetweenArtistsBecomePlainSpaces()
    {
        String nbsp = String.valueOf((char) 160);
        SpotifyEmbed.Listing listing = SpotifyEmbed.parse(page("Pitbull", "["
                + track("Timber", "Pitbull," + nbsp + "Kesha", 204134) + "]"));
        assertEquals("Pitbull, Kesha - Timber", SpotifyEmbed.queries(listing, 10).get(0));
    }

    @Test
    public void theEmbedAddressFollowsTheLinkType()
    {
        assertEquals("https://open.spotify.com/embed/playlist/1Sf3tTAGYgJZRFFXaQ7HuM",
                SpotifyEmbed.url("playlist", "1Sf3tTAGYgJZRFFXaQ7HuM"));
        assertEquals("https://open.spotify.com/embed/artist/0TnOYISbd1XYRBk9myaseg",
                SpotifyEmbed.url("artist", "0TnOYISbd1XYRBk9myaseg"));
    }

    @Test
    public void aFullPlaylistSaysSpotifyOnlySharedTheFirstHundred()
    {
        assertEquals("Body", SpotifyEmbed.playlistTitle("Body", 39));
        assertEquals("All Out 2000s (first 100 songs)", SpotifyEmbed.playlistTitle("All Out 2000s", SpotifyEmbed.PLAYLIST_LIMIT));
    }
}

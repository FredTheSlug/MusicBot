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

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads a playlist's or an artist's songs from Spotify's public embed player (open.spotify.com/embed/...), the
 * widget websites show. Since March 2026 Spotify's Web API no longer gives an app playlist contents (only playlists
 * the logged-in user owns or collaborates on) nor an artist's top tracks, while the embed page still lists them: up
 * to 100 songs of a playlist, an artist's top 10. The list is the page's Next.js data:
 * {@code __NEXT_DATA__ -> props.pageProps.state.data.entity -> {name, trackList: [{title, subtitle, duration, entityType}]}},
 * where {@code subtitle} is the artists joined with ", ".
 */
final class SpotifyEmbed
{
    /** The most songs the embed player shows of a playlist. */
    static final int PLAYLIST_LIMIT = 100;
    static final String UNREADABLE = "Spotify didn't send that list. Try again in a moment.";

    private static final Pattern NEXT_DATA = Pattern.compile(
            "<script id=\"__NEXT_DATA__\" type=\"application/json\">(.*?)</script>", Pattern.DOTALL);

    private SpotifyEmbed()
    {
    }

    /** The embed page of a link: {@code type} is "playlist" or "artist", {@code id} the link's id. */
    static String url(String type, String id)
    {
        return "https://open.spotify.com/embed/" + type + "/" + id;
    }

    /**
     * The name and songs on an embed page. {@link NotFound} for Spotify's "not found" page (a private, deleted or
     * mistyped link: HTTP 200 with {@code pageProps.status} 404); {@link IllegalStateException} with
     * {@link #UNREADABLE} when the page has no list.
     */
    static Listing parse(String html)
    {
        Matcher m = NEXT_DATA.matcher(html == null ? "" : html);
        if (!m.find())
            throw new IllegalStateException(UNREADABLE);
        JsonObject entity;
        try
        {
            JsonObject pageProps = JsonParser.parseString(m.group(1)).getAsJsonObject()
                    .getAsJsonObject("props").getAsJsonObject("pageProps");
            JsonElement status = pageProps.get("status");
            if (status != null && status.isJsonPrimitive() && status.getAsJsonPrimitive().isNumber() && status.getAsInt() == 404)
                throw new NotFound();
            entity = pageProps.getAsJsonObject("state").getAsJsonObject("data").getAsJsonObject("entity");
        }
        catch (NotFound e)
        {
            throw e;
        }
        catch (RuntimeException e)
        {
            throw new IllegalStateException(UNREADABLE);
        }
        if (entity == null || !entity.has("trackList") || !entity.get("trackList").isJsonArray())
            throw new IllegalStateException(UNREADABLE);
        List<Item> items = new ArrayList<>();
        for (JsonElement el : entity.getAsJsonArray("trackList"))
        {
            if (!el.isJsonObject())
                continue;
            JsonObject row = el.getAsJsonObject();
            items.add(new Item(text(row, "title"), text(row, "subtitle"),
                    row.has("duration") && row.get("duration").isJsonPrimitive() ? row.get("duration").getAsLong() : 0L,
                    text(row, "entityType")));
        }
        return new Listing(text(entity, "name"), items);
    }

    /** "artists - title" searches for the songs (the title alone without artists), at most {@code max}; episodes and nameless rows are left out. */
    static List<String> queries(Listing listing, int max)
    {
        List<String> out = new ArrayList<>();
        for (Item item : listing.items)
        {
            if (out.size() >= max)
                break;
            if (item.title.isBlank() || !(item.entityType.isEmpty() || "track".equals(item.entityType)))
                continue;
            out.add(item.artists.isBlank() ? item.title : item.artists + " - " + item.title);
        }
        return out;
    }

    /** A playlist's name as the bot shows it: a full page means Spotify only shared the first {@link #PLAYLIST_LIMIT} songs. */
    static String playlistTitle(String name, int songs)
    {
        return songs >= PLAYLIST_LIMIT ? name + " (first " + PLAYLIST_LIMIT + " songs)" : name;
    }

    /** Non-breaking space: the embed page puts one after each comma between artists. */
    private static final char NBSP = (char) 160;

    private static String text(JsonObject o, String key)
    {
        JsonElement el = o.get(key);
        return el != null && el.isJsonPrimitive() ? el.getAsString().replace(NBSP, ' ').trim() : "";
    }

    /** Spotify's "not found" page: the link is private, deleted or mistyped. */
    static final class NotFound extends IllegalStateException
    {
        NotFound()
        {
            super("Spotify couldn't find that.");
        }
    }

    static final class Listing
    {
        final String name;
        final List<Item> items;

        Listing(String name, List<Item> items)
        {
            this.name = name;
            this.items = Collections.unmodifiableList(items);
        }
    }

    static final class Item
    {
        final String title;
        final String artists;
        final long durationMs;
        final String entityType;

        Item(String title, String artists, long durationMs, String entityType)
        {
            this.title = title;
            this.artists = artists;
            this.durationMs = durationMs;
            this.entityType = entityType;
        }
    }
}

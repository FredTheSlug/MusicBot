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

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** A web sign-in: who signed in with Discord, and the servers they were in then. Kept by {@link SessionStore}. */
final class AuthSession
{
    static final String CTX_KEY = "webAuthSession";

    volatile long lastUsedMs;
    final long discordUserId;
    final String displayName;
    final String discriminator;
    final String avatarUrl;
    final Set<Long> oauthGuildIds;

    AuthSession(long lastUsedMs, long discordUserId, String displayName, String discriminator, String avatarUrl, Set<Long> oauthGuildIds)
    {
        this.lastUsedMs = lastUsedMs;
        this.discordUserId = discordUserId;
        this.displayName = displayName;
        this.discriminator = discriminator;
        this.avatarUrl = avatarUrl != null ? avatarUrl : "";
        if (oauthGuildIds == null || oauthGuildIds.isEmpty())
            this.oauthGuildIds = Set.of();
        else
            this.oauthGuildIds = Collections.unmodifiableSet(new HashSet<>(oauthGuildIds));
    }
}

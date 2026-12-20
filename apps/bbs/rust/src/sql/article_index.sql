SELECT source_article_id, coalesce(title_topic, title) AS title, title_season, title_team, author,
       coalesce(published_at, discovered_at) AS at, introduction,
       substr(body_text, 1, 800) AS body_head,
       (SELECT coalesce(jsonb_agg(tag ORDER BY position), '[]'::jsonb)
          FROM article_tags WHERE article_id = articles.id) AS tags,
       (SELECT id FROM article_images WHERE article_id = articles.id ORDER BY position LIMIT 1) AS cover,
       article_ai.overview_json ->> 'tldr' AS tldr
FROM articles
LEFT JOIN article_ai ON article_ai.article_id = articles.id AND article_ai.status = 'ready'
WHERE articles.status = 'fetched'
ORDER BY at DESC, listing_position ASC, articles.id DESC

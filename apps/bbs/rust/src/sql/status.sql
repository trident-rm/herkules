SELECT
 count(*)::int AS total,
 count(*) FILTER (WHERE a.status = 'fetched')::int AS fetched,
 count(*) FILTER (WHERE a.status = 'skipped')::int AS skipped,
 count(*) FILTER (WHERE a.status = 'fetched' AND ai.status = 'ready')::int AS ai_ready,
 count(*) FILTER (WHERE a.status = 'fetched' AND ai.article_id IS NULL)::int AS ai_missing,
 (SELECT count(*)::int FROM article_tags JOIN articles ON articles.id=article_tags.article_id AND articles.status='fetched') AS tags,
 (SELECT count(*)::int FROM article_images JOIN articles ON articles.id=article_images.article_id AND articles.status='fetched') AS images,
 (SELECT count(*)::int FROM article_links JOIN articles ON articles.id=article_links.article_id AND articles.status='fetched') AS links,
 (SELECT count(*)::int FROM kb_entities WHERE article_count>0) AS entities,
 (SELECT last_reconciled_at FROM bot_state WHERE id=1) AS bot_reconciled_at,
 (SELECT max(started_at) FROM poll_runs) AS last_checked_at,
 (SELECT max(backfill_completed_at) FROM sources) AS backfill_completed_at,
 (SELECT name FROM sources ORDER BY created_at LIMIT 1) AS site_name,
 (SELECT site_url FROM sources ORDER BY created_at LIMIT 1) AS site_url,
 (SELECT max(finished_at) FROM import_runs WHERE ok AND NOT noop) AS imported_at
FROM articles a LEFT JOIN article_ai ai ON ai.article_id = a.id

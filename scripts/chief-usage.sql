-- duckdb -cmd "SET VARIABLE rollout = '/absolute/path/to/rollout.jsonl'" < scripts/chief-usage.sql
-- Attribute each request to the last user message in this session. Only counts are returned.
WITH records AS (
  SELECT ordinal AS seq, type, payload
  FROM read_json(getvariable('rollout'), format='newline_delimited',
    columns={ordinal:'BIGINT', type:'VARCHAR', payload:'JSON'}, maximum_object_size=67108864)
  WHERE type = 'token_usage_record' OR (type='response_item' AND (payload->>'role')='user')
), tagged AS (
  SELECT *, last_value(CASE WHEN type='response_item' THEN seq END IGNORE NULLS)
    OVER (ORDER BY seq) AS turn
  FROM records
), requests AS (
  SELECT turn, payload->'usage' AS usage
  FROM tagged WHERE type='token_usage_record'
  QUALIFY row_number() OVER (PARTITION BY payload->>'response_id' ORDER BY seq)=1
), updates AS (
  SELECT seq, split_part(payload->>'$.content[0].text','Recovery context:',1) AS body
  FROM records WHERE type='response_item'
)
SELECT CASE
  WHEN body LIKE '%Blocked on T3 request%' THEN 'approval or question'
  WHEN body LIKE '%worker finished%' THEN 'worker result'
  WHEN body LIKE '%is ready:%' THEN 'ready'
  ELSE 'other updates' END AS includes_event,
  count(DISTINCT turn) AS updates, count(*) AS requests,
  round(count(*)/count(DISTINCT turn),1) AS requests_per_update,
  round(avg((usage->>'input_tokens')::BIGINT)) AS mean_context,
  sum((usage->>'cached_input_tokens')::BIGINT) AS cached,
  sum((usage->>'input_tokens')::BIGINT - (usage->>'cached_input_tokens')::BIGINT) AS fresh,
  sum((usage->>'output_tokens')::BIGINT) AS generated
FROM requests JOIN updates ON turn=seq
WHERE starts_with(body,'Automated t3nfold update')
GROUP BY 1 ORDER BY requests DESC;

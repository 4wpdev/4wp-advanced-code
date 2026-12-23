-- Queries for bin/compare-sql-mysql.mjs. One statement per block, blocks are split by an empty line.
-- "-- plan" compares EXPLAIN too, "-- ordered" compares the row order, "-- error" expects the same error code.

-- plan
SELECT p.ID, p.post_title, pm.meta_value AS price
FROM wp_posts p
JOIN wp_postmeta pm ON pm.post_id = p.ID AND pm.meta_key = '_price'
WHERE p.post_type = 'product' AND p.post_status = 'publish'
  AND CAST(pm.meta_value AS DECIMAL(10,2)) < 50;

-- plan
SELECT autoload, COUNT(*) AS options, ROUND(SUM(LENGTH(option_value)) / 1024) AS kb
FROM wp_options
GROUP BY autoload;

-- plan ordered
SELECT option_name, ROUND(LENGTH(option_value) / 1024) AS kb
FROM wp_options
WHERE autoload IN ('yes', 'on', 'auto-on', 'auto')
ORDER BY LENGTH(option_value) DESC, option_name
LIMIT 10;

-- plan
SELECT p.ID, p.post_title
FROM wp_posts p
JOIN wp_term_relationships tr ON tr.object_id = p.ID
JOIN wp_term_taxonomy tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
JOIN wp_terms t ON t.term_id = tt.term_id
WHERE tt.taxonomy = 'category' AND t.slug = 'news'
  AND p.post_status = 'publish';

-- plan
SELECT SUBSTRING_INDEX(option_name, '_', 1) AS prefix,
       COUNT(*) AS options,
       SUM(LENGTH(option_value)) AS bytes,
       SUM(autoload IN ('yes', 'on', 'auto-on', 'auto')) AS loaded
FROM wp_options
WHERE option_name NOT LIKE '\_%'
GROUP BY prefix
ORDER BY options DESC, prefix
LIMIT 20;

-- plan
SELECT hook, status, COUNT(*) AS n
FROM wp_actionscheduler_actions
GROUP BY hook, status
ORDER BY n DESC
LIMIT 10;

-- plan
SELECT COUNT(*) AS orders, SUM(CAST(pm.meta_value AS DECIMAL(26,8))) AS total
FROM wp_posts p
JOIN wp_postmeta pm ON pm.post_id = p.ID AND pm.meta_key = '_order_total'
WHERE p.post_type = 'shop_order' AND p.post_status = 'wc-completed';

-- plan
SELECT COUNT(*) AS orders, SUM(total_amount) AS total
FROM wp_wc_orders
WHERE type = 'shop_order' AND status = 'wc-completed';

-- plan
SELECT pm.meta_key, COUNT(*) AS n
FROM wp_postmeta pm
LEFT JOIN wp_posts p ON p.ID = pm.post_id
WHERE p.ID IS NULL
GROUP BY pm.meta_key
ORDER BY n DESC;

SHOW TABLES LIKE 'wp\_%';

-- plan
SELECT * FROM wp_posts WHERE ID = 101;

-- plan
SELECT ID, post_title FROM wp_posts WHERE ID IN (101, 102, 103);

-- plan
SELECT ID FROM wp_posts WHERE ID BETWEEN 100 AND 130;

-- plan ordered
SELECT ID, post_title FROM wp_posts WHERE post_type = 'post' AND post_status = 'publish' ORDER BY post_date DESC LIMIT 10;

-- plan ordered
SELECT ID, post_title FROM wp_posts WHERE post_type = 'post' ORDER BY post_title, ID LIMIT 10;

-- plan ordered
SELECT ID, post_title FROM wp_posts ORDER BY ID DESC LIMIT 5;

-- plan ordered
SELECT ID, post_title FROM wp_posts ORDER BY post_date DESC, ID DESC LIMIT 5;

-- plan
SELECT post_id FROM wp_postmeta WHERE meta_key = '_sku' AND meta_value = 'SKU-1200';

-- plan
SELECT post_id FROM wp_postmeta WHERE meta_value = 'SKU-1200';

-- plan
SELECT meta_key, meta_value FROM wp_postmeta WHERE post_id = 1200;

-- plan
SELECT option_value FROM wp_options WHERE option_name = 'siteurl';

-- plan
SELECT option_name FROM wp_options WHERE option_name LIKE '\_transient\_%';

-- plan
SELECT option_name, option_value FROM wp_options WHERE option_name LIKE 'seo_tools_setting_1%';

-- plan
SELECT option_name FROM wp_options WHERE option_name LIKE '%setting_1%';

-- plan
SELECT ID FROM wp_posts WHERE YEAR(post_date) = 2025 AND post_type = 'post' AND post_status = 'publish';

-- plan
SELECT ID FROM wp_posts WHERE post_type = 'post' AND post_status = 'publish' AND post_date >= '2025-01-01' AND post_date < '2026-01-01';

-- plan
SELECT post_type, COUNT(*) AS n FROM wp_posts GROUP BY post_type;

-- plan
SELECT post_type, post_status, COUNT(*) AS n FROM wp_posts GROUP BY post_type, post_status ORDER BY n DESC, post_type, post_status;

-- plan
SELECT COUNT(*) FROM wp_posts;

-- plan
SELECT COUNT(*) FROM wp_postmeta WHERE meta_key = '_price';

-- plan
SELECT DISTINCT meta_key FROM wp_postmeta;

-- plan
SELECT DISTINCT post_type FROM wp_posts;

-- plan
SELECT u.display_name, COUNT(*) AS posts
FROM wp_users u JOIN wp_posts p ON p.post_author = u.ID
WHERE p.post_type = 'post' AND p.post_status = 'publish'
GROUP BY u.ID ORDER BY posts DESC;

-- plan
SELECT u.ID, u.user_login, um.meta_value FROM wp_users u JOIN wp_usermeta um ON um.user_id = u.ID AND um.meta_key = 'billing_city' WHERE um.meta_value = 'Lutsk';

-- plan
SELECT p.ID, a.meta_value AS price, b.meta_value AS stock
FROM wp_posts p
JOIN wp_postmeta a ON a.post_id = p.ID AND a.meta_key = '_price'
JOIN wp_postmeta b ON b.post_id = p.ID AND b.meta_key = '_stock_status'
WHERE p.post_type = 'product' AND p.post_status = 'publish' AND b.meta_value = 'outofstock';

-- plan
SELECT p.ID FROM wp_posts p LEFT JOIN wp_postmeta pm ON pm.post_id = p.ID AND pm.meta_key = '_yoast_wpseo_focuskw' WHERE p.post_type = 'post' AND pm.meta_id IS NULL;

-- plan
SELECT * FROM wp_wc_orders WHERE customer_id = 25;

-- plan
SELECT * FROM wp_wc_orders WHERE billing_email = 'buyer6100@mail.example';

-- plan
SELECT * FROM wp_wc_orders WHERE LOWER(billing_email) = 'buyer6100@mail.example';

-- plan
SELECT id, total_amount FROM wp_wc_orders WHERE status = 'wc-completed' AND total_amount > 400;

-- plan
SELECT * FROM wp_postmeta WHERE meta_key = 5;

-- plan
SELECT comment_ID FROM wp_comments WHERE comment_approved = '1' ORDER BY comment_date_gmt DESC LIMIT 5;

-- plan
SELECT comment_approved, COUNT(*) FROM wp_comments GROUP BY comment_approved;

-- plan
SELECT COUNT(*) FROM wp_comments WHERE comment_approved = 'spam';

-- plan
SELECT status, COUNT(*) AS n FROM wp_actionscheduler_actions WHERE hook = 'old_plugin_ping' GROUP BY status;

-- plan
SELECT * FROM wp_actionscheduler_actions WHERE status = 'pending' AND scheduled_date_gmt <= '2026-11-01' ORDER BY scheduled_date_gmt LIMIT 25;

-- plan
SELECT uri, SUM(count) AS views FROM wp_statistics_pages GROUP BY uri ORDER BY views DESC, uri LIMIT 5;

-- plan
SELECT t.name, tt.count FROM wp_terms t JOIN wp_term_taxonomy tt ON tt.term_id = t.term_id WHERE tt.taxonomy = 'product_cat';

SELECT o.status, COUNT(*) AS n, ROUND(AVG(o.total_amount), 2) AS avg_total, MIN(o.total_amount) AS lo, MAX(o.total_amount) AS hi FROM wp_wc_orders o GROUP BY o.status;

SELECT DATE_FORMAT(date_created_gmt, '%Y-%m') AS month, COUNT(*) AS n, SUM(total_amount) AS total FROM wp_wc_orders WHERE date_created_gmt >= NOW() - INTERVAL 6 MONTH GROUP BY month ORDER BY month;

SELECT ID, post_title FROM wp_posts WHERE ID IN (SELECT post_id FROM wp_postmeta WHERE meta_key = '_stock' AND meta_value = 0);

SELECT COUNT(*) FROM wp_posts p WHERE NOT EXISTS (SELECT 1 FROM wp_postmeta pm WHERE pm.post_id = p.ID);

SELECT COUNT(*) FROM wp_postmeta WHERE post_id NOT IN (SELECT ID FROM wp_posts);

SELECT p.ID, (SELECT COUNT(*) FROM wp_postmeta pm WHERE pm.post_id = p.ID) AS metas FROM wp_posts p WHERE p.ID BETWEEN 1000 AND 1010;

SELECT x.post_type, x.n FROM (SELECT post_type, COUNT(*) AS n FROM wp_posts GROUP BY post_type) x WHERE x.n > 500;

WITH big AS (SELECT post_id, COUNT(*) AS n FROM wp_postmeta GROUP BY post_id) SELECT n, COUNT(*) AS posts FROM big GROUP BY n ORDER BY n;

SELECT meta_key, COUNT(*) AS n FROM wp_postmeta GROUP BY meta_key HAVING n > 1000 ORDER BY n DESC, meta_key;

SELECT 'post' AS src, COUNT(*) AS n FROM wp_posts UNION ALL SELECT 'meta', COUNT(*) FROM wp_postmeta ORDER BY n DESC;

SELECT post_status FROM wp_posts UNION SELECT status FROM wp_wc_orders;

SELECT CASE WHEN total_amount < 100 THEN 'small' WHEN total_amount < 300 THEN 'middle' ELSE 'large' END AS size, COUNT(*) AS n FROM wp_wc_orders GROUP BY size;

SELECT GROUP_CONCAT(slug ORDER BY slug SEPARATOR '|') AS slugs FROM wp_terms WHERE term_id > 5;

SELECT 7 / 2, 7 DIV 2, 7 % 2, 1 / 3, 10 / 0, 1.5 * 2, 0.1 + 0.2, ROUND(2.5), ROUND(-2.5), ROUND(1234.567, 1), ROUND(1250, -2), '5 apples' + 1;

SELECT NULL = NULL, NULL IS NULL, 1 <=> NULL, NOT NULL, 1 IN (2, NULL), 0 OR NULL, 0 AND NULL, 1 BETWEEN 0 AND NULL;

SELECT 'ABC' = 'abc', 'a' = 'a ', 'résumé' = 'resume', 'a' < 'B', 'x' LIKE 'X', 'a_b' LIKE 'a\_b', 'axb' LIKE 'a\_b', 'abc' = 0, '10' = 10, '1e1' = 10;

SELECT CONCAT('a', NULL), CONCAT_WS('-', 'a', NULL, 'b'), LENGTH('Київ'), CHAR_LENGTH('Київ'), UPPER('ab'), LEFT('abcdef', 3), RIGHT('abcdef', 2), SUBSTRING('abcdef', 2, 3), SUBSTRING('abcdef', -3), REPLACE('a-b-c', '-', '+'), LPAD('7', 3, '0'), INSTR('foobar', 'bar'), TRIM('  x '), REVERSE('abc'), LOCATE('b', 'abcb', 3);

SELECT DATE('2026-02-28 10:00:00'), '2026-01-31' + INTERVAL 1 MONTH, DATE_SUB('2026-03-31', INTERVAL 1 MONTH), DATEDIFF('2026-03-01', '2026-02-01'), YEAR('2026-05-06'), DATE_FORMAT('2026-05-06 07:08:09', '%d.%m.%Y %H:%i'), UNIX_TIMESTAMP('2026-01-01 00:00:00'), '2026-01-01 10:00:00' + INTERVAL 90 MINUTE;

SELECT COALESCE(NULL, NULL, 3), IFNULL(NULL, 'x'), NULLIF(1, 1), IF(0, 'y', 'n'), GREATEST(3, 9, 4), LEAST(3, 9, 4), FLOOR(-1.5), CEIL(1.2), ABS(-3), MOD(10, 3), CAST('12.345' AS DECIMAL(10,2)), CAST('12abc' AS SIGNED), CAST(1.6 AS SIGNED), FORMAT(1234567.891, 2);

SELECT CAST(meta_value AS SIGNED) AS s, COUNT(*) FROM wp_postmeta WHERE meta_key = 'total_sales' AND meta_value > 395 GROUP BY s ORDER BY s;

-- ordered
SELECT meta_value FROM wp_postmeta WHERE meta_key = '_stock' AND post_id < 1030 ORDER BY meta_value, post_id;

-- ordered
SELECT meta_value FROM wp_postmeta WHERE meta_key = '_stock' AND post_id < 1030 ORDER BY meta_value + 0 DESC, post_id;

-- ordered
SELECT option_name FROM wp_options ORDER BY option_name;

SELECT COUNT(DISTINCT post_id), COUNT(meta_value), COUNT(*) FROM wp_postmeta;

SELECT p.ID, p.post_title, r.ID FROM wp_posts r RIGHT JOIN wp_posts p ON r.post_parent = p.ID AND r.post_type = 'attachment' WHERE p.ID BETWEEN 1595 AND 1605;

SELECT SUM(meta_value) AS total, AVG(meta_value) AS a FROM wp_postmeta WHERE meta_key = '_stock';

SELECT COUNT(*) FROM wp_users u, wp_usermeta m WHERE u.ID = m.user_id AND m.meta_key = 'billing_country' AND m.meta_value = 'pl';

SELECT user_id, COUNT(*) c FROM wp_usermeta JOIN wp_users ON ID = user_id GROUP BY user_id HAVING c < 4;

-- error
SELEC * FROM wp_posts;

-- error
SELECT * FROM wp_post;

-- error
SELECT titel FROM wp_posts;

-- error
SELECT ID FROM wp_posts p JOIN wp_users u ON u.ID = p.post_author;

-- error
SELECT post_type, post_title, COUNT(*) FROM wp_posts GROUP BY post_type;

-- error
SELECT post_title, COUNT(*) FROM wp_posts;

-- error
SELECT ID FROM wp_posts WHERE COUNT(*) > 1;

-- error
SELECT foo(1);

-- error
SELECT * FROM wp_posts WHERE;

-- error
SELECT (SELECT ID, post_title FROM wp_posts LIMIT 1);

-- error
SELECT (SELECT ID FROM wp_posts);

-- error
SELECT p.ID FROM wp_posts;

-- error
SELECT * FROM wp_posts p JOIN wp_users p ON 1 = 1;

-- error
SELECT ID FROM wp_posts UNION SELECT ID, user_login FROM wp_users;

-- error
CREATE INDEX meta_value ON wp_postmeta (meta_value);

-- error
CREATE INDEX meta_key ON wp_postmeta (meta_key(50));

-- error
INSERT INTO wp_options (option_name, option_value) VALUES ('siteurl', 'x');

-- error
INSERT INTO wp_terms (term_id, name, slug) VALUES (1, 'x', 'x');

-- error
INSERT INTO wp_users (ID, user_login) VALUES ('abc', 'x');

-- error
INSERT INTO wp_terms (name) VALUES ('a', 'b');

-- error
SELECT LENGTH();

-- error
SELECT * FROM (SELECT 1);

-- change
UPDATE wp_options SET autoload = 'no' WHERE option_name LIKE 'widget\_%'; SELECT autoload, COUNT(*) FROM wp_options GROUP BY autoload;

-- change
DELETE pm FROM wp_postmeta pm LEFT JOIN wp_posts p ON p.ID = pm.post_id WHERE p.ID IS NULL; SELECT COUNT(*) FROM wp_postmeta;

-- change
DELETE FROM wp_posts WHERE post_type = 'revision' ORDER BY ID LIMIT 100; SELECT COUNT(*), MIN(ID) FROM wp_posts WHERE post_type = 'revision';

-- change
INSERT INTO wp_terms (name, slug) VALUES ('A', 'a'), ('B', 'b'); SELECT * FROM wp_terms WHERE term_id > 10;

-- change
UPDATE wp_postmeta SET meta_value = ROUND(meta_value * 1.1, 2) WHERE meta_key = '_price' AND post_id < 1010; SELECT post_id, meta_value FROM wp_postmeta WHERE meta_key = '_price' AND post_id < 1012;

-- change
INSERT INTO wp_termmeta (term_id, meta_key, meta_value) SELECT term_id, 'copied', slug FROM wp_terms WHERE term_id < 4; SELECT * FROM wp_termmeta WHERE meta_key = 'copied';

-- change
UPDATE wp_posts p JOIN wp_wc_orders o ON o.id = p.ID SET p.post_status = o.status; SELECT COUNT(*) FROM wp_posts p JOIN wp_wc_orders o ON o.id = p.ID WHERE p.post_status <> o.status;

-- change plan
CREATE INDEX key_value ON wp_postmeta (meta_key(191), meta_value(32)); SELECT post_id FROM wp_postmeta WHERE meta_key = '_sku' AND meta_value = 'SKU-1200';

-- change plan
CREATE INDEX email ON wp_users (user_email, display_name); SELECT display_name FROM wp_users WHERE user_email = 'olena@shop.example';

-- change plan
ALTER TABLE wp_wc_orders ADD INDEX amount (total_amount); SELECT id FROM wp_wc_orders WHERE total_amount > 415;

-- change plan
ALTER TABLE wp_posts DROP INDEX type_status_date, DROP INDEX type_status_author; SELECT ID FROM wp_posts WHERE post_type = 'post' AND post_status = 'publish';

-- change
ALTER TABLE wp_terms ADD COLUMN note varchar(20) NOT NULL DEFAULT 'n' AFTER slug; SELECT * FROM wp_terms WHERE term_id < 3;

-- change
RENAME TABLE wp_statistics_pages TO zz_wp_statistics_pages; SHOW TABLES LIKE '%statistics%';

-- plan
SELECT p.post_title, c.comment_author FROM wp_comments c JOIN wp_posts p ON p.ID = c.comment_post_ID WHERE c.comment_approved = '0';

-- plan
SELECT c.comment_post_ID, COUNT(*) AS n FROM wp_comments c GROUP BY c.comment_post_ID ORDER BY n DESC, c.comment_post_ID LIMIT 5;

-- plan
SELECT * FROM wp_users WHERE user_email LIKE '%@shop.example';

-- plan
SELECT * FROM wp_users WHERE user_login = 'marko' OR user_login = 'olena';

-- plan
SELECT * FROM wp_users WHERE user_login = 'marko' AND user_email = 'marko@shop.example';

-- plan
SELECT ID, user_login FROM wp_users WHERE user_registered > '2026-06-01';

-- plan
SELECT meta_id FROM wp_postmeta WHERE post_id = 1100 AND meta_key = '_price';

-- plan
SELECT post_id, meta_value FROM wp_postmeta WHERE meta_key IN ('_price', '_sku') AND post_id = 1100;

-- plan
SELECT MAX(ID) FROM wp_posts WHERE post_type = 'product';

-- plan
SELECT post_status, COUNT(*) FROM wp_posts WHERE post_type = 'product' GROUP BY post_status;

-- plan
SELECT post_author, COUNT(*) FROM wp_posts GROUP BY post_author;

-- plan
SELECT ID FROM wp_posts WHERE post_parent = 150;

-- plan
SELECT ID FROM wp_posts WHERE post_name = 'product-15';

-- plan
SELECT * FROM wp_options WHERE autoload = 'yes';

-- plan
SELECT option_name FROM wp_options WHERE autoload <> 'yes';

-- plan
SELECT COUNT(*) FROM wp_options WHERE LENGTH(option_value) > 10000;

-- plan
SELECT o.id, u.display_name FROM wp_wc_orders o JOIN wp_users u ON u.ID = o.customer_id WHERE o.status = 'wc-refunded' AND o.date_created_gmt > '2026-06-01';

-- plan
SELECT u.ID, u.display_name FROM wp_users u LEFT JOIN wp_wc_orders o ON o.customer_id = u.ID WHERE o.id IS NULL;

-- plan
SELECT u.display_name, SUM(o.total_amount) AS spent FROM wp_wc_orders o JOIN wp_users u ON u.ID = o.customer_id WHERE o.status = 'wc-completed' GROUP BY u.ID ORDER BY spent DESC, u.ID LIMIT 5;

-- plan
SELECT a.uri, b.uri FROM wp_statistics_pages a JOIN wp_statistics_pages b ON a.id = b.id AND a.page_id < b.page_id WHERE a.count = 60;

-- plan
SELECT * FROM wp_actionscheduler_actions WHERE hook = 'shop_sync_stock' AND status = 'failed';

-- plan
SELECT * FROM wp_actionscheduler_actions WHERE status = 'failed' ORDER BY action_id DESC LIMIT 10;

-- plan
SELECT hook, COUNT(*) FROM wp_actionscheduler_actions WHERE status = 'complete' GROUP BY hook;

-- plan
SELECT meta_value, COUNT(*) AS n FROM wp_usermeta WHERE meta_key = 'billing_city' GROUP BY meta_value ORDER BY n DESC;

-- plan
SELECT p.ID FROM wp_posts p JOIN wp_postmeta m ON m.post_id = p.ID WHERE m.meta_key = '_stock' AND m.meta_value + 0 = 0 AND p.post_status = 'publish';

-- plan ordered
SELECT ID, post_date FROM wp_posts WHERE post_type = 'product' ORDER BY post_date LIMIT 5;

-- plan ordered
SELECT ID, post_date FROM wp_posts WHERE post_type IN ('post', 'page') AND post_status = 'publish' ORDER BY post_date DESC LIMIT 5;

-- plan ordered
SELECT option_id, option_name FROM wp_options ORDER BY option_name LIMIT 5;

-- plan
SELECT COUNT(*) FROM wp_wc_orders WHERE date_created_gmt BETWEEN '2026-01-01' AND '2026-01-31';

-- plan
SELECT * FROM wp_wc_orders WHERE date_created_gmt > '2023-02-01';

-- plan
SELECT customer_id, COUNT(*) AS n FROM wp_wc_orders GROUP BY customer_id HAVING n > 8;

SELECT x.meta_key FROM (SELECT meta_key, COUNT(*) AS n FROM wp_postmeta GROUP BY meta_key) x LEFT JOIN wp_usermeta u ON u.meta_key = x.meta_key WHERE u.umeta_id IS NULL AND x.n < 500;

SELECT o1.customer_id, o1.id FROM wp_wc_orders o1 WHERE o1.total_amount = (SELECT MAX(o2.total_amount) FROM wp_wc_orders o2 WHERE o2.customer_id = o1.customer_id) AND o1.customer_id < 20;

SELECT DATEDIFF(NOW(), MAX(date_created_gmt)) AS days, DATE(MIN(date_created_gmt)) AS first_day FROM wp_wc_orders;

SELECT table_name FROM information_schema.tables WHERE table_schema = 'nothing';

SELECT DISTINCT status, currency FROM wp_wc_orders ORDER BY status DESC;

SELECT SUM(total_amount) / COUNT(*) AS a, AVG(total_amount) AS b, SUM(tax_amount) AS t FROM wp_wc_orders WHERE status = 'wc-refunded';

SELECT p.post_type, SUM(LENGTH(p.post_content)) AS bytes, AVG(LENGTH(p.post_content)) AS a FROM wp_posts p GROUP BY p.post_type;

SELECT COUNT(*) FROM wp_terms a CROSS JOIN wp_terms b;

SELECT * FROM wp_term_taxonomy JOIN wp_terms USING (term_id) WHERE taxonomy = 'category';

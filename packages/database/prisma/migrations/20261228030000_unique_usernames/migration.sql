BEGIN;

LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;

CREATE FUNCTION nucb_username_key(display_name text)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN lower(btrim(regexp_replace(display_name, '[[:space:]]+', ' ', 'g')));

-- Keep the oldest active account under each name. Rename later duplicates in
-- place so user IDs, email sign-in, group membership, and attribution survive.
DO $$
DECLARE
    duplicate record;
    base_name text;
    candidate text;
    suffix text;
    next_number integer;
BEGIN
    FOR duplicate IN
        SELECT id, display_name FROM (
            SELECT id, display_name,
                   row_number() OVER (
                       PARTITION BY nucb_username_key(display_name)
                       ORDER BY (disabled_at IS NULL) DESC, created_at, id
                   ) AS position
            FROM users
            WHERE password_hash IS NOT NULL
        ) AS ranked
        WHERE position > 1
        ORDER BY nucb_username_key(display_name), position
    LOOP
        base_name := btrim(regexp_replace(duplicate.display_name, '[[:space:]]+', ' ', 'g'));
        next_number := 2;
        LOOP
            suffix := ' (' || next_number || ')';
            candidate := rtrim(left(base_name, 80 - length(suffix))) || suffix;
            EXIT WHEN NOT EXISTS (
                SELECT 1 FROM users
                WHERE password_hash IS NOT NULL
                  AND nucb_username_key(display_name) = nucb_username_key(candidate)
            );
            next_number := next_number + 1;
        END LOOP;
        UPDATE users SET display_name = candidate, updated_at = CURRENT_TIMESTAMP
        WHERE id = duplicate.id;
    END LOOP;
END
$$;

-- Pending invitations and attribution-only users have no claimed username.
CREATE UNIQUE INDEX users_username_key
ON users (nucb_username_key(display_name))
WHERE password_hash IS NOT NULL;

COMMIT;

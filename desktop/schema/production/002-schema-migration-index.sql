-- Keep migration history queryable without changing financial tables or behavior.
CREATE INDEX idx_schema_migrations_appliedAt ON schema_migrations(appliedAt);

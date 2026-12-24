-- P247 自定义字段定义(F7 等):sys_fielddef
CREATE TABLE IF NOT EXISTS sys_fielddef (
    id          TEXT PRIMARY KEY,
    entity      TEXT NOT NULL,
    code        TEXT NOT NULL,
    name        TEXT NOT NULL,
    data_type   INTEGER NOT NULL,
    dict_type_code TEXT,
    group_name  TEXT,
    is_required INTEGER NOT NULL DEFAULT 0,
    is_sensitive INTEGER NOT NULL DEFAULT 0,
    max_length  INTEGER,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    is_active   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL,
    UNIQUE(entity, code)
);

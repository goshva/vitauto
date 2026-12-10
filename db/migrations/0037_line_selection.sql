-- 0037_line_selection: разделение «глобальная бизнес-отметка» (line_mark.marked — НЕ
-- трогаем, семантика утверждена) и «временный выбор действия на экране» (line_selection).
-- Строка выбора принадлежит действующему лицу (actor_id) / сеансу: два пользователя
-- (или два сеанса одного пользователя с разным токеном) не видят и не задевают выбор
-- друг друга (задача E2/E3). Без этого один пользователь выполнял операцию над
-- отмеченными строками другого.
--
-- actor_id NULL — пометка от служебного пути без сессии (демо/заголовок X-Role):
-- единственный «прото-актор», чтобы пустые сеансы не смешивались с вошедшими.

CREATE TABLE IF NOT EXISTS "line_selection" (
    "line_id" uuid NOT NULL REFERENCES "public"."line" ("id") ON DELETE cascade ON UPDATE no action,
    "actor_id" uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001',
    "marked_at" timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY ("line_id", "actor_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "line_selection_actor_idx" ON "line_selection" ("actor_id");--> statement-breakpoint
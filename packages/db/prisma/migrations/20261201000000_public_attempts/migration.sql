-- Additive migration: public exam portal (/vao-thi) guest attempts.
-- The PublicAttempt model existed in schema.prisma without a migration, so
-- databases deployed with `prisma migrate deploy` had no table and every
-- share-code start failed with Prisma P2021. Idempotent so databases that
-- were synced with `db push` are left intact.

-- CreateTable
CREATE TABLE IF NOT EXISTS "PublicAttempt" (
    "id" TEXT NOT NULL,
    "guestTokenHash" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "quizVersionId" TEXT NOT NULL,
    "guestName" TEXT,
    "seed" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'started',
    "answers" JSONB NOT NULL,
    "checked" JSONB NOT NULL,
    "score" DOUBLE PRECISION,
    "totalPoints" DOUBLE PRECISION,
    "passed" BOOLEAN,
    "result" JSONB,
    "violations" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PublicAttempt_guestTokenHash_quizVersionId_createdAt_idx" ON "PublicAttempt"("guestTokenHash", "quizVersionId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PublicAttempt_guestTokenHash_quizId_status_idx" ON "PublicAttempt"("guestTokenHash", "quizId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PublicAttempt_quizId_status_idx" ON "PublicAttempt"("quizId", "status");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PublicAttempt_quizId_fkey') THEN
    ALTER TABLE "PublicAttempt" ADD CONSTRAINT "PublicAttempt_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "Quiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PublicAttempt_quizVersionId_fkey') THEN
    ALTER TABLE "PublicAttempt" ADD CONSTRAINT "PublicAttempt_quizVersionId_fkey" FOREIGN KEY ("quizVersionId") REFERENCES "QuizVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

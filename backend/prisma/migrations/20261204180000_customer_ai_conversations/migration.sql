-- CreateTable
CREATE TABLE "customer_conversations" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "sessionToken" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "messages" JSONB NOT NULL DEFAULT '[]',
    "draftOrder" JSONB,
    "submittedOrderNumber" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_conversations_businessId_sessionToken_updatedAt_idx" ON "customer_conversations"("businessId", "sessionToken", "updatedAt" DESC);

-- AddForeignKey
ALTER TABLE "customer_conversations" ADD CONSTRAINT "customer_conversations_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

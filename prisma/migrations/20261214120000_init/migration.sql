-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('NOT_CONNECTED', 'VERIFIED', 'ERROR');

-- CreateEnum
CREATE TYPE "TemplateStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CartStatus" AS ENUM ('TRACKING', 'SKIPPED', 'RECOVERED', 'EXPIRED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "SkipReason" AS ENUM ('GUEST', 'NO_PHONE', 'NO_CONSENT', 'BELOW_MIN', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'CANCELLED', 'SKIPPED_OVERDUE');

-- CreateEnum
CREATE TYPE "OptOutSource" AS ENUM ('BUTTON', 'TEXT');

-- CreateTable
CREATE TABLE "AuthToken" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "authorizedAppId" TEXT,
    "salesChannelId" TEXT,
    "type" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "accessToken" TEXT NOT NULL,
    "tokenType" TEXT NOT NULL,
    "expiresIn" INTEGER NOT NULL,
    "expireDate" TIMESTAMP(3) NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "scope" TEXT,

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Merchant" (
    "id" TEXT NOT NULL,
    "authorizedAppId" TEXT NOT NULL,
    "storeName" TEXT NOT NULL,
    "storefrontUrl" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Europe/Istanbul',
    "licenceActive" BOOLEAN NOT NULL DEFAULT false,
    "licenceCheckedAt" TIMESTAMP(3),
    "lastCaptureAt" TIMESTAMP(3),
    "webhooksRegisteredAt" TIMESTAMP(3),
    "uninstalledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Merchant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppConnection" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "phoneNumberId" TEXT,
    "wabaId" TEXT,
    "accessTokenEnc" TEXT,
    "accessTokenLast4" TEXT,
    "appSecretEnc" TEXT,
    "connectionKey" TEXT NOT NULL,
    "verifyToken" TEXT NOT NULL,
    "displayName" TEXT,
    "qualityRating" TEXT,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'NOT_CONNECTED',
    "webhookVerifiedAt" TIMESTAMP(3),
    "signedWebhookAt" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppTemplate" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "metaStatus" "TemplateStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
    "metaTemplateId" TEXT,
    "rejectedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlowSettings" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "settingsJson" JSONB NOT NULL,
    "campaignId" TEXT,
    "campaignConfigHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlowSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryCart" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "customerId" TEXT,
    "phone" TEXT,
    "customerFirstName" TEXT,
    "totalPrice" DECIMAL(12,2) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "productSummary" TEXT,
    "lastActivityDate" TIMESTAMP(3) NOT NULL,
    "status" "CartStatus" NOT NULL,
    "skipReason" "SkipReason",
    "stepsSent" INTEGER NOT NULL DEFAULT 0,
    "couponCode" TEXT,
    "recoveredOrderId" TEXT,
    "recoveredTotal" DECIMAL(12,2),
    "recoveredWithCoupon" BOOLEAN NOT NULL DEFAULT false,
    "recoveredAt" TIMESTAMP(3),
    "anonymizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecoveryCart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledMessage" (
    "id" TEXT NOT NULL,
    "recoveryCartId" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "sendAt" TIMESTAMP(3) NOT NULL,
    "status" "MessageStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "metaMessageId" TEXT,
    "templateName" TEXT,
    "error" TEXT,
    "couponCode" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduledMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageCounter" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "messagesSent" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsageCounter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptOut" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "customerId" TEXT,
    "source" "OptOutSource" NOT NULL,
    "syncedToIkas" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptOut_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscountGrant" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "couponCode" TEXT NOT NULL,
    "couponAddedAt" TIMESTAMP(3),
    "discountLabel" TEXT NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "scheduledMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscountGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobState" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobState_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuthToken_authorizedAppId_key" ON "AuthToken"("authorizedAppId");

-- CreateIndex
CREATE UNIQUE INDEX "Merchant_authorizedAppId_key" ON "Merchant"("authorizedAppId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppConnection_merchantId_key" ON "WhatsAppConnection"("merchantId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppConnection_connectionKey_key" ON "WhatsAppConnection"("connectionKey");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppTemplate_merchantId_name_language_key" ON "WhatsAppTemplate"("merchantId", "name", "language");

-- CreateIndex
CREATE UNIQUE INDEX "FlowSettings_merchantId_key" ON "FlowSettings"("merchantId");

-- CreateIndex
CREATE INDEX "RecoveryCart_merchantId_status_idx" ON "RecoveryCart"("merchantId", "status");

-- CreateIndex
CREATE INDEX "RecoveryCart_createdAt_idx" ON "RecoveryCart"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryCart_merchantId_cartId_key" ON "RecoveryCart"("merchantId", "cartId");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduledMessage_metaMessageId_key" ON "ScheduledMessage"("metaMessageId");

-- CreateIndex
CREATE INDEX "ScheduledMessage_status_sendAt_idx" ON "ScheduledMessage"("status", "sendAt");

-- CreateIndex
CREATE INDEX "ScheduledMessage_merchantId_status_idx" ON "ScheduledMessage"("merchantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduledMessage_recoveryCartId_stepIndex_key" ON "ScheduledMessage"("recoveryCartId", "stepIndex");

-- CreateIndex
CREATE UNIQUE INDEX "UsageCounter_merchantId_month_key" ON "UsageCounter"("merchantId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "OptOut_merchantId_phone_key" ON "OptOut"("merchantId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "DiscountGrant_scheduledMessageId_key" ON "DiscountGrant"("scheduledMessageId");

-- CreateIndex
CREATE INDEX "DiscountGrant_merchantId_customerId_createdAt_idx" ON "DiscountGrant"("merchantId", "customerId", "createdAt");

-- AddForeignKey
ALTER TABLE "ScheduledMessage" ADD CONSTRAINT "ScheduledMessage_recoveryCartId_fkey" FOREIGN KEY ("recoveryCartId") REFERENCES "RecoveryCart"("id") ON DELETE CASCADE ON UPDATE CASCADE;


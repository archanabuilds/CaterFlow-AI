-- AlterTable
ALTER TABLE "menu_items"
ADD COLUMN "priceAdjustmentPerPlate" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "imageUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN "isCustomerVisible" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "eligiblePackageCategories" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "menu_items_businessId_isCustomerVisible_isAvailable_idx" ON "menu_items"("businessId", "isCustomerVisible", "isAvailable");

-- CreateTable
CREATE TABLE "catering_packages" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "foodCategory" TEXT NOT NULL DEFAULT 'Standard Veg',
    "dietaryType" TEXT NOT NULL DEFAULT 'veg',
    "basePricePerPlate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "minimumGuestCount" INTEGER,
    "imageUrl" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isCustomerVisible" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catering_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catering_package_items" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "menuItemId" UUID NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT true,
    "additionalPricePerPlate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "categoryLabel" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catering_package_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "catering_packages_businessId_name_key" ON "catering_packages"("businessId", "name");

-- CreateIndex
CREATE INDEX "catering_packages_businessId_isActive_isCustomerVisible_idx" ON "catering_packages"("businessId", "isActive", "isCustomerVisible");

-- CreateIndex
CREATE UNIQUE INDEX "catering_package_items_packageId_menuItemId_key" ON "catering_package_items"("packageId", "menuItemId");

-- CreateIndex
CREATE INDEX "catering_package_items_businessId_packageId_idx" ON "catering_package_items"("businessId", "packageId");

-- AddForeignKey
ALTER TABLE "catering_packages" ADD CONSTRAINT "catering_packages_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catering_package_items" ADD CONSTRAINT "catering_package_items_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catering_package_items" ADD CONSTRAINT "catering_package_items_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "catering_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catering_package_items" ADD CONSTRAINT "catering_package_items_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

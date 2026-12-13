-- Geo fencing for mobile / portal punches

-- AlterTable: employees can be exempt from geo fencing (field staff)
ALTER TABLE "employees" ADD COLUMN "geo_fence_exempt" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: geo_fences
CREATE TABLE "geo_fences" (
    "id" SERIAL NOT NULL,
    "uuid" TEXT NOT NULL,
    "tenant_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radius" INTEGER NOT NULL DEFAULT 200,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "geo_fences_pkey" PRIMARY KEY ("id")
);

-- CreateTable: employee_geo_fences
CREATE TABLE "employee_geo_fences" (
    "employee_id" INTEGER NOT NULL,
    "geo_fence_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_geo_fences_pkey" PRIMARY KEY ("employee_id","geo_fence_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "geo_fences_uuid_key" ON "geo_fences"("uuid");
CREATE INDEX "geo_fences_tenant_id_idx" ON "geo_fences"("tenant_id");

-- AddForeignKey
ALTER TABLE "geo_fences" ADD CONSTRAINT "geo_fences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "employee_geo_fences" ADD CONSTRAINT "employee_geo_fences_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "employee_geo_fences" ADD CONSTRAINT "employee_geo_fences_geo_fence_id_fkey" FOREIGN KEY ("geo_fence_id") REFERENCES "geo_fences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RoomChatMessage" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RoomChatMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RoomChatMessage_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "RoomChatMessage_roomId_createdAt_id_idx" ON "RoomChatMessage"("roomId", "createdAt", "id");
CREATE INDEX "RoomChatMessage_createdAt_idx" ON "RoomChatMessage"("createdAt");

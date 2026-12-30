using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Pumi.Migrations
{
    /// <inheritdoc />
    public partial class RetryBotDeliveries : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "LeaseId",
                schema: "pumi",
                table: "zalo_bot_processed_messages",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "LeaseUntil",
                schema: "pumi",
                table: "zalo_bot_processed_messages",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PendingReply",
                schema: "pumi",
                table: "zalo_bot_processed_messages",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "LeaseId",
                schema: "pumi",
                table: "telegram_bot_processed_messages",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "LeaseUntil",
                schema: "pumi",
                table: "telegram_bot_processed_messages",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PendingReply",
                schema: "pumi",
                table: "telegram_bot_processed_messages",
                type: "text",
                nullable: true);

            // Only failed or in-flight replies need the retention scan. Dropping the columns drops these indexes.
            migrationBuilder.Sql("""
                CREATE INDEX ix_telegram_pending_reply_age ON pumi.telegram_bot_processed_messages ("ProcessedAt")
                WHERE "PendingReply" IS NOT NULL;
                CREATE INDEX ix_zalo_pending_reply_age ON pumi.zalo_bot_processed_messages ("ProcessedAt")
                WHERE "PendingReply" IS NOT NULL;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "LeaseId",
                schema: "pumi",
                table: "zalo_bot_processed_messages");

            migrationBuilder.DropColumn(
                name: "LeaseUntil",
                schema: "pumi",
                table: "zalo_bot_processed_messages");

            migrationBuilder.DropColumn(
                name: "PendingReply",
                schema: "pumi",
                table: "zalo_bot_processed_messages");

            migrationBuilder.DropColumn(
                name: "LeaseId",
                schema: "pumi",
                table: "telegram_bot_processed_messages");

            migrationBuilder.DropColumn(
                name: "LeaseUntil",
                schema: "pumi",
                table: "telegram_bot_processed_messages");

            migrationBuilder.DropColumn(
                name: "PendingReply",
                schema: "pumi",
                table: "telegram_bot_processed_messages");
        }
    }
}

using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Ledger.Migrations
{
    /// <inheritdoc />
    public partial class BankConnections : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "bank_connections",
                schema: "ledger",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Provider = table.Column<string>(type: "text", nullable: false),
                    ProtectedAccessToken = table.Column<string>(type: "text", nullable: false),
                    ProtectedRefreshToken = table.Column<string>(type: "text", nullable: true),
                    AccessTokenExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    WebhookSecret = table.Column<string>(type: "text", nullable: false),
                    RemoteWebhookId = table.Column<string>(type: "text", nullable: true),
                    ConnectedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_bank_connections", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_bank_connections_Provider_WebhookSecret",
                schema: "ledger",
                table: "bank_connections",
                columns: new[] { "Provider", "WebhookSecret" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_bank_connections_UserId_Provider",
                schema: "ledger",
                table: "bank_connections",
                columns: new[] { "UserId", "Provider" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "bank_connections",
                schema: "ledger");
        }
    }
}

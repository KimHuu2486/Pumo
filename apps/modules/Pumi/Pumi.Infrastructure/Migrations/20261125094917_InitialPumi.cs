using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Pumi.Migrations
{
    /// <inheritdoc />
    public partial class InitialPumi : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "pumi");

            migrationBuilder.CreateTable(
                name: "drafts",
                schema: "pumi",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: false),
                    Text = table.Column<string>(type: "text", nullable: false),
                    AmountVnd = table.Column<long>(type: "bigint", nullable: true),
                    IsExpense = table.Column<bool>(type: "boolean", nullable: true),
                    BusinessDate = table.Column<DateOnly>(type: "date", nullable: false),
                    ReceiptDate = table.Column<DateOnly>(type: "date", nullable: true),
                    Merchant = table.Column<string>(type: "text", nullable: true),
                    ExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    Note = table.Column<string>(type: "text", nullable: true),
                    OccurredDate = table.Column<DateOnly>(type: "date", nullable: true),
                    SourceWalletId = table.Column<Guid>(type: "uuid", nullable: true),
                    PurposeWalletId = table.Column<Guid>(type: "uuid", nullable: true),
                    GoalId = table.Column<Guid>(type: "uuid", nullable: true),
                    CandidatesJson = table.Column<string>(type: "text", nullable: true),
                    Cancelled = table.Column<bool>(type: "boolean", nullable: false),
                    TransactionId = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_drafts", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "interactions",
                schema: "pumi",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: false),
                    Kind = table.Column<string>(type: "text", nullable: false),
                    RequestFingerprint = table.Column<string>(type: "text", nullable: false),
                    PromptText = table.Column<string>(type: "text", nullable: false),
                    ResponseJson = table.Column<string>(type: "text", nullable: false),
                    BusinessDate = table.Column<DateOnly>(type: "date", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_interactions", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_drafts_TransactionId",
                schema: "pumi",
                table: "drafts",
                column: "TransactionId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_drafts_UserId_BusinessDate",
                schema: "pumi",
                table: "drafts",
                columns: new[] { "UserId", "BusinessDate" });

            migrationBuilder.CreateIndex(
                name: "IX_drafts_UserId_RequestId",
                schema: "pumi",
                table: "drafts",
                columns: new[] { "UserId", "RequestId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_interactions_UserId_BusinessDate",
                schema: "pumi",
                table: "interactions",
                columns: new[] { "UserId", "BusinessDate" });

            migrationBuilder.CreateIndex(
                name: "IX_interactions_UserId_RequestId",
                schema: "pumi",
                table: "interactions",
                columns: new[] { "UserId", "RequestId" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "drafts",
                schema: "pumi");

            migrationBuilder.DropTable(
                name: "interactions",
                schema: "pumi");
        }
    }
}

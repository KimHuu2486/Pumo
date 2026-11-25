using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Identity.Migrations
{
    /// <inheritdoc />
    public partial class AddSessionDeviceMetadata : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "CreatedAt",
                schema: "identity",
                table: "sessions",
                type: "timestamp with time zone",
                nullable: false,
                defaultValue: new DateTimeOffset(new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)));

            migrationBuilder.AddColumn<string>(
                name: "DeviceLabel",
                schema: "identity",
                table: "sessions",
                type: "character varying(120)",
                maxLength: 120,
                nullable: false,
                defaultValue: "Trình duyệt Web");

            migrationBuilder.Sql(
                """
                UPDATE identity.sessions
                SET "CreatedAt" = "ExpiresAt" - INTERVAL '30 days'
                WHERE "CreatedAt" <= '1970-01-02T00:00:00Z'::timestamptz;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CreatedAt",
                schema: "identity",
                table: "sessions");

            migrationBuilder.DropColumn(
                name: "DeviceLabel",
                schema: "identity",
                table: "sessions");
        }
    }
}

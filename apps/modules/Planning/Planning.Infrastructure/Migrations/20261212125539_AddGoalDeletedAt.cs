using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Planning.Migrations
{
    /// <inheritdoc />
    public partial class AddGoalDeletedAt : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "DeletedAt",
                schema: "planning",
                table: "goals",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "DeletedAt",
                schema: "planning",
                table: "goals");
        }
    }
}

// Purpose: Resolve authenticated identity claims and translate known exceptions into HTTP ProblemDetails.
using System.Security.Claims;
using FluentValidation;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Pumo.Shared.Validation;

namespace Pumo.BuildingBlocks.Web;

/// <summary>
/// Extracts strongly typed account and session identifiers from validated JWT claims.
/// </summary>
public static class RequestOwner
{
    /// <summary>Reads the authenticated account identifier from the 'sub' claim.</summary>
    public static Guid GetId(ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue("sub")!);

    /// <summary>Reads the authenticated session identifier from the 'sid' claim.</summary>
    public static Guid GetSessionId(ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue("sid")!);
}

/// <summary>
/// Centralized HTTP exception boundary mapping known exceptions to RFC 9457 ProblemDetails.
/// </summary>
public static class PumoExceptionHandling
{
    /// <summary>Configures global ProblemDetails exception handling for all API endpoints.</summary>
    public static IApplicationBuilder UsePumoExceptionHandling(this IApplicationBuilder app) =>
        app.UseExceptionHandler(errorApp => errorApp.Run(async context =>
        {
            var error = context.Features.Get<IExceptionHandlerFeature>()?.Error;
            switch (error)
            {
                case ValidationException validation:
                {
                    var errors = InputRules.Errors(validation);
                    var detail = string.Join(" ", errors.Values.SelectMany(messages => messages));
                    await Results.ValidationProblem(
                        errors,
                        detail: detail,
                        statusCode: StatusCodes.Status422UnprocessableEntity).ExecuteAsync(context);
                    return;
                }
                case DomainRuleException domainError:
                {
                    await Results.Problem(
                        detail: domainError.Message,
                        statusCode: StatusCodes.Status422UnprocessableEntity).ExecuteAsync(context);
                    return;
                }
                case NotImplementedException todo:
                {
                    var environment = context.RequestServices.GetRequiredService<IHostEnvironment>();
                    await Results.Problem(
                        title: "Not Implemented",
                        statusCode: StatusCodes.Status501NotImplemented,
                        detail: environment.IsDevelopment() ? todo.Message : null).ExecuteAsync(context);
                    return;
                }
                case BadHttpRequestException badRequest:
                {
                    var statusCode = badRequest.StatusCode is >= 400 and < 500
                        ? badRequest.StatusCode
                        : StatusCodes.Status400BadRequest;
                    var detail = statusCode == StatusCodes.Status413PayloadTooLarge
                        ? "Kích thước dữ liệu gửi lên vượt giới hạn cho phép."
                        : "Dữ liệu yêu cầu không hợp lệ.";
                    await Results.Problem(detail: detail, statusCode: statusCode).ExecuteAsync(context);
                    return;
                }
                case OperationCanceledException when context.RequestAborted.IsCancellationRequested:
                {
                    if (!context.Response.HasStarted)
                    {
                        context.Response.StatusCode = StatusCodes.Status499ClientClosedRequest;
                    }

                    return;
                }
                default:
                {
                    context.Response.StatusCode = StatusCodes.Status500InternalServerError;
                    await context.Response.WriteAsJsonAsync(new { error = "Internal server error" });
                    return;
                }
            }
        }));
}

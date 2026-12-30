// Purpose: Resolve authenticated identity claims and translate exceptions into RFC 9457 ProblemDetails via .NET 10 IExceptionHandler.
using System.Security.Claims;
using FluentValidation;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Cors.Infrastructure;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;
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
/// .NET 10 <see cref="IExceptionHandler"/> translating validation, domain, protocol and unexpected errors into uniform RFC 9457 ProblemDetails.
/// </summary>
public sealed class PumoExceptionHandler(
    IHostEnvironment environment,
    ILogger<PumoExceptionHandler> logger) : IExceptionHandler
{
    /// <inheritdoc />
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext,
        Exception exception,
        CancellationToken cancellationToken)
    {
        // ExceptionHandlerMiddleware clears the response before invoking handlers, stripping inbound CORS headers.
        // Re-apply the configured CORS policy so cross-origin clients can read 4xx/422/500 ProblemDetails payloads.
        await ApplyCorsHeadersIfNeededAsync(httpContext);

        switch (exception)
        {
            case ValidationException validation:
            {
                var errors = InputRules.Errors(validation);
                var detail = string.Join(" ", errors.Values.SelectMany(messages => messages));
                await Results.ValidationProblem(
                    errors,
                    detail: detail,
                    statusCode: StatusCodes.Status422UnprocessableEntity).ExecuteAsync(httpContext);
                return true;
            }
            case DomainRuleException domainError:
            {
                await Results.Problem(
                    detail: domainError.Message,
                    statusCode: domainError.StatusCode).ExecuteAsync(httpContext);
                return true;
            }
            case NotImplementedException todo:
            {
                await Results.Problem(
                    title: "Not Implemented",
                    statusCode: StatusCodes.Status501NotImplemented,
                    detail: environment.IsDevelopment() ? todo.Message : null).ExecuteAsync(httpContext);
                return true;
            }
            case BadHttpRequestException badRequest:
            {
                var statusCode = badRequest.StatusCode is >= 400 and < 500
                    ? badRequest.StatusCode
                    : StatusCodes.Status400BadRequest;
                var detail = statusCode switch
                {
                    StatusCodes.Status413PayloadTooLarge => "Kích thước dữ liệu gửi lên vượt giới hạn cho phép.",
                    StatusCodes.Status415UnsupportedMediaType => "Định dạng nội dung không được hỗ trợ.",
                    _ => "Dữ liệu yêu cầu không hợp lệ."
                };
                await Results.Problem(detail: detail, statusCode: statusCode).ExecuteAsync(httpContext);
                return true;
            }
            case OperationCanceledException when httpContext.RequestAborted.IsCancellationRequested:
            {
                if (!httpContext.Response.HasStarted)
                {
                    httpContext.Response.StatusCode = StatusCodes.Status499ClientClosedRequest;
                }

                return true;
            }
            default:
            {
                var safeMethod = httpContext.Request.Method
                    .Replace("\r", string.Empty, StringComparison.Ordinal)
                    .Replace("\n", string.Empty, StringComparison.Ordinal);
                var safePath = (httpContext.Request.Path.Value ?? string.Empty)
                    .Replace("\r", string.Empty, StringComparison.Ordinal)
                    .Replace("\n", string.Empty, StringComparison.Ordinal);
                logger.LogError(
                    exception,
                    "Unhandled exception on {Method} {Path}.",
                    safeMethod,
                    safePath);
                await Results.Problem(
                    title: "Lỗi hệ thống",
                    detail: environment.IsDevelopment()
                        ? exception.Message
                        : "Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau.",
                    statusCode: StatusCodes.Status500InternalServerError).ExecuteAsync(httpContext);
                return true;
            }
        }
    }

    internal static async Task ApplyCorsHeadersIfNeededAsync(HttpContext httpContext)
    {
        if (httpContext.Response.HasStarted ||
            !httpContext.Request.Headers.ContainsKey(HeaderNames.Origin))
        {
            return;
        }

        var corsService = httpContext.RequestServices.GetService<ICorsService>();
        var policyProvider = httpContext.RequestServices.GetService<ICorsPolicyProvider>();
        if (corsService is null || policyProvider is null)
        {
            return;
        }

        var endpoint = httpContext.Features.Get<IExceptionHandlerFeature>()?.Endpoint ?? httpContext.GetEndpoint();
        if (endpoint?.Metadata.GetMetadata<IDisableCorsAttribute>() is not null)
        {
            return;
        }

        var policyName = endpoint?.Metadata.GetMetadata<IEnableCorsAttribute>()?.PolicyName;
        var policy = await policyProvider.GetPolicyAsync(httpContext, policyName);
        if (policy is null)
        {
            return;
        }

        var result = corsService.EvaluatePolicy(httpContext, policy);
        corsService.ApplyResult(result, httpContext.Response);
    }

    internal static bool IsRoutineClientOrDomainException(Exception? exception, HttpContext httpContext) =>
        exception is ValidationException or DomainRuleException or BadHttpRequestException ||
        (exception is OperationCanceledException && httpContext.RequestAborted.IsCancellationRequested);
}

/// <summary>
/// Centralized HTTP exception boundary registration mapping known and unexpected exceptions to RFC 9457 ProblemDetails.
/// </summary>
public static class PumoExceptionHandling
{
    /// <summary>Registers RFC 9457 ProblemDetails services and <see cref="PumoExceptionHandler"/>.</summary>
    public static IServiceCollection AddPumoExceptionHandling(this IServiceCollection services)
    {
        services.AddProblemDetails();
        services.AddExceptionHandler<PumoExceptionHandler>();
        services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);
        return services;
    }

    /// <summary>Configures global ProblemDetails exception handling with Error-log suppression for routine 4xx/422 exceptions.</summary>
    public static IApplicationBuilder UsePumoExceptionHandling(this IApplicationBuilder app)
    {
        var hasRegisteredHandler = app.ApplicationServices
            .GetServices<IExceptionHandler>()
            .Any(handler => handler is PumoExceptionHandler);

        var options = new ExceptionHandlerOptions
        {
            // Suppress ExceptionHandlerMiddleware's duplicate Error log:
            // routine 4xx/422/499 errors should not emit Error logs, and 500s are logged once by PumoExceptionHandler.
            SuppressDiagnosticsCallback = context =>
                context.ExceptionHandledBy is ExceptionHandledType.ExceptionHandlerService or ExceptionHandledType.ExceptionHandlerDelegate ||
                PumoExceptionHandler.IsRoutineClientOrDomainException(context.Exception, context.HttpContext)
        };

        if (!hasRegisteredHandler)
        {
            var environment = app.ApplicationServices.GetRequiredService<IHostEnvironment>();
            var logger = app.ApplicationServices.GetRequiredService<ILoggerFactory>()
                .CreateLogger<PumoExceptionHandler>();
            var fallbackHandler = new PumoExceptionHandler(environment, logger);
            options.ExceptionHandler = async context =>
            {
                var error = context.Features.Get<IExceptionHandlerFeature>()?.Error;
                if (error is not null)
                {
                    await fallbackHandler.TryHandleAsync(context, error, context.RequestAborted);
                }
            };
        }

        app.UseExceptionHandler(options);
        app.Use(async (context, next) =>
        {
            await next();
            if (context.Response.StatusCode is StatusCodes.Status405MethodNotAllowed or StatusCodes.Status415UnsupportedMediaType &&
                !context.Response.HasStarted &&
                context.Response.ContentLength is null or 0 &&
                string.IsNullOrEmpty(context.Response.ContentType))
            {
                await PumoExceptionHandler.ApplyCorsHeadersIfNeededAsync(context);
                var detail = context.Response.StatusCode == StatusCodes.Status415UnsupportedMediaType
                    ? "Định dạng nội dung không được hỗ trợ."
                    : "Phương thức HTTP không được hỗ trợ.";
                await Results.Problem(detail: detail, statusCode: context.Response.StatusCode).ExecuteAsync(context);
            }
        });
        return app;
    }
}

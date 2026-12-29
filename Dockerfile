# Multi-stage Dockerfile for Pumo.Api (.NET 10 Modular Monolith)
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

# Copy build/package configuration and project files first for NuGet layer caching
COPY global.json .editorconfig ./
COPY apps/Pumo.Api.csproj apps/
COPY apps/building-blocks/Pumo.BuildingBlocks.Abstractions/Pumo.BuildingBlocks.Abstractions.csproj apps/building-blocks/Pumo.BuildingBlocks.Abstractions/
COPY apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/Pumo.BuildingBlocks.Infrastructure.csproj apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/
COPY apps/building-blocks/Pumo.BuildingBlocks.Web/Pumo.BuildingBlocks.Web.csproj apps/building-blocks/Pumo.BuildingBlocks.Web/
COPY apps/shared/Pumo.Shared/Pumo.Shared.csproj apps/shared/Pumo.Shared/
COPY apps/modules/Identity/Identity.Contracts/Identity.Contracts.csproj apps/modules/Identity/Identity.Contracts/
COPY apps/modules/Identity/Identity.Domain/Identity.Domain.csproj apps/modules/Identity/Identity.Domain/
COPY apps/modules/Identity/Identity.Application/Identity.Application.csproj apps/modules/Identity/Identity.Application/
COPY apps/modules/Identity/Identity.Infrastructure/Identity.Infrastructure.csproj apps/modules/Identity/Identity.Infrastructure/
COPY apps/modules/Identity/Identity.API/Identity.API.csproj apps/modules/Identity/Identity.API/
COPY apps/modules/Ledger/Ledger.Contracts/Ledger.Contracts.csproj apps/modules/Ledger/Ledger.Contracts/
COPY apps/modules/Ledger/Ledger.Domain/Ledger.Domain.csproj apps/modules/Ledger/Ledger.Domain/
COPY apps/modules/Ledger/Ledger.Application/Ledger.Application.csproj apps/modules/Ledger/Ledger.Application/
COPY apps/modules/Ledger/Ledger.Infrastructure/Ledger.Infrastructure.csproj apps/modules/Ledger/Ledger.Infrastructure/
COPY apps/modules/Ledger/Ledger.API/Ledger.API.csproj apps/modules/Ledger/Ledger.API/
COPY apps/modules/Notifications/Notifications.Contracts/Notifications.Contracts.csproj apps/modules/Notifications/Notifications.Contracts/
COPY apps/modules/Notifications/Notifications.Domain/Notifications.Domain.csproj apps/modules/Notifications/Notifications.Domain/
COPY apps/modules/Notifications/Notifications.Application/Notifications.Application.csproj apps/modules/Notifications/Notifications.Application/
COPY apps/modules/Notifications/Notifications.Infrastructure/Notifications.Infrastructure.csproj apps/modules/Notifications/Notifications.Infrastructure/
COPY apps/modules/Notifications/Notifications.API/Notifications.API.csproj apps/modules/Notifications/Notifications.API/
COPY apps/modules/Planning/Planning.Contracts/Planning.Contracts.csproj apps/modules/Planning/Planning.Contracts/
COPY apps/modules/Planning/Planning.Domain/Planning.Domain.csproj apps/modules/Planning/Planning.Domain/
COPY apps/modules/Planning/Planning.Application/Planning.Application.csproj apps/modules/Planning/Planning.Application/
COPY apps/modules/Planning/Planning.Infrastructure/Planning.Infrastructure.csproj apps/modules/Planning/Planning.Infrastructure/
COPY apps/modules/Planning/Planning.API/Planning.API.csproj apps/modules/Planning/Planning.API/
COPY apps/modules/Pumi/Pumi.Contracts/Pumi.Contracts.csproj apps/modules/Pumi/Pumi.Contracts/
COPY apps/modules/Pumi/Pumi.Domain/Pumi.Domain.csproj apps/modules/Pumi/Pumi.Domain/
COPY apps/modules/Pumi/Pumi.Application/Pumi.Application.csproj apps/modules/Pumi/Pumi.Application/
COPY apps/modules/Pumi/Pumi.Infrastructure/Pumi.Infrastructure.csproj apps/modules/Pumi/Pumi.Infrastructure/
COPY apps/modules/Pumi/Pumi.API/Pumi.API.csproj apps/modules/Pumi/Pumi.API/
COPY apps/modules/Recurring/Recurring.Contracts/Recurring.Contracts.csproj apps/modules/Recurring/Recurring.Contracts/
COPY apps/modules/Recurring/Recurring.Domain/Recurring.Domain.csproj apps/modules/Recurring/Recurring.Domain/
COPY apps/modules/Recurring/Recurring.Application/Recurring.Application.csproj apps/modules/Recurring/Recurring.Application/
COPY apps/modules/Recurring/Recurring.Infrastructure/Recurring.Infrastructure.csproj apps/modules/Recurring/Recurring.Infrastructure/
COPY apps/modules/Recurring/Recurring.API/Recurring.API.csproj apps/modules/Recurring/Recurring.API/

RUN dotnet restore apps/Pumo.Api.csproj

COPY apps ./apps

RUN dotnet publish apps/Pumo.Api.csproj -c Release -o /app/publish --no-restore /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS api
WORKDIR /app

ARG BUILD_COMMIT=""
ENV HOST=0.0.0.0 \
    PORT=8080 \
    ASPNETCORE_ENVIRONMENT=Production \
    Database__MigrateOnStartup=true \
    PUMO_BUILD_COMMIT=${BUILD_COMMIT}

COPY --from=build /app/publish ./

USER app
EXPOSE 8080

ENTRYPOINT ["dotnet", "Pumo.Api.dll"]

# Colocated API + loopback Pumi Agent target used by staging and production deployments.
FROM python:3.12-slim-trixie AS agent-deps
WORKDIR /service
COPY --from=ghcr.io/astral-sh/uv:0.11.29 /uv /usr/local/bin/uv
COPY apps/pumi-agent/pyproject.toml apps/pumi-agent/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache

FROM python:3.12-slim-trixie AS pumi-staging
RUN apt-get update && apt-get install -y --no-install-recommends libicu76 libgssapi-krb5-2 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=api /usr/share/dotnet /usr/share/dotnet
COPY --from=agent-deps /service/.venv /service/.venv
COPY apps/pumi-agent/src /service/src
WORKDIR /app
COPY --from=build /app/publish ./
ARG BUILD_COMMIT=""
ENV HOST=0.0.0.0 PORT=8080 ASPNETCORE_ENVIRONMENT=Production Database__MigrateOnStartup=true \
    PUMO_BUILD_COMMIT=${BUILD_COMMIT} DOTNET_RUNNING_IN_CONTAINER=true \
    PYTHONPATH=/service/src PYTHONDONTWRITEBYTECODE=1
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/service/.venv/bin/python", "-m", "pumi.combined"]

FROM api AS runtime

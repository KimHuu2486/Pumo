# Multi-stage Dockerfile for Pumo.Api (.NET 10 Modular Monolith)
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY global.json ./
COPY apps ./apps

RUN dotnet publish apps/Pumo.Api.csproj -c Release -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app

ENV HOST=0.0.0.0 \
    PORT=8080 \
    ASPNETCORE_ENVIRONMENT=Production \
    Database__MigrateOnStartup=true

COPY --from=build /app/publish ./

USER app
EXPOSE 8080

ENTRYPOINT ["dotnet", "Pumo.Api.dll"]

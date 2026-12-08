FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY NexusOms.Api.csproj ./
RUN dotnet restore NexusOms.Api.csproj
COPY . .
RUN dotnet publish NexusOms.Api.csproj --no-restore -c Release -o /out

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
ENV urls=http://0.0.0.0:8080 DataPath=/app/data/nexus-oms.db
COPY --from=build /out ./
RUN mkdir -p /app/data && chown app:app /app/data
USER $APP_UID
ENV HOME=/app/data
EXPOSE 8080
ENTRYPOINT ["dotnet", "NexusOms.Api.dll"]

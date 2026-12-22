"""Monta o app: configuração, middlewares, tratamento de erros e rotas."""
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.responses import JSONResponse

from .database import engine, get_session
from .logs import get_logger
from .match import RuleError
from .migrate import migrate
from .routes import admin, auth, live, players, public, vote
from .security import sync_admin

log = get_logger()
production = os.getenv('APP_ENV') == 'production'
if production and os.getenv('COOKIE_SECURE', 'true') != 'true':
    raise RuntimeError('HTTPS cookie obrigatório')

MAX_BODY_BYTES = 65536
SECURITY_HEADERS = {
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https:; frame-ancestors 'none'; "
                               "base-uri 'none'; form-action 'self'",
}


@asynccontextmanager
async def lifespan(app):
    """Ao iniciar: atualiza o banco (migrations) e garante o admin do .env."""
    migrate(engine)
    with Session(engine) as session:
        sync_admin(session)
    yield


def docs_path(path):
    return None if production else path


app = FastAPI(lifespan=lifespan, docs_url=docs_path('/docs'), redoc_url=docs_path('/redoc'),
              openapi_url=docs_path('/openapi.json'))


@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    # Nunca devolve o valor recebido: ele pode conter senha.
    errors = exc.errors()
    fields = sorted({'.'.join(str(part) for part in e['loc'][1:]) or 'corpo' for e in errors})
    custom = [e['msg'].removeprefix('Value error, ') for e in errors if e['type'] == 'value_error']
    return JSONResponse({'detail': custom[0] if custom else 'Dados inválidos', 'fields': fields}, status_code=422)


@app.exception_handler(RuleError)
async def rule_broken(request, exc):
    return JSONResponse({'detail': str(exc)}, status_code=409)


@app.exception_handler(Exception)
async def internal_error(request, exc):
    log.error('erro_interno', exc_info=exc, extra={'fields': {'method': request.method, 'path': request.url.path}})
    return JSONResponse({'detail': 'Erro interno. Tente novamente.'}, status_code=500)


async def body_too_large(request):
    """Lê o corpo até o limite; True se passou dele."""
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_BODY_BYTES:
            return True
    request._body = bytes(body)
    return False


@app.middleware('http')
async def guard(request, call_next):
    """Em toda requisição: recusa corpo grande demais e acrescenta os cabeçalhos de segurança."""
    if request.method in ('POST', 'PUT', 'PATCH') and await body_too_large(request):
        return JSONResponse({'detail': 'Requisição muito grande'}, status_code=413)
    response = await call_next(request)
    response.headers.update(SECURITY_HEADERS)
    if production:
        response.headers['Strict-Transport-Security'] = 'max-age=31536000'
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    return response


@app.get('/api/health', include_in_schema=False)
def health(session: Session = Depends(get_session)):
    session.execute(text('SELECT 1'))
    return {'status': 'ok'}


for module in (auth, players, public, vote, live, admin):
    app.include_router(module.router)
app.mount('/', StaticFiles(directory='frontend', html=True), name='frontend')

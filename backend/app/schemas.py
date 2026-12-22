"""Formato aceito em cada requisição. Campos inesperados são recusados."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, StrictBool, StrictInt, field_validator, model_validator

MAX_INT = 2147483647
PHOTO_MAX_LENGTH = 2048

# Campos de payload aceitos por ação ao vivo; ações fora daqui não levam payload.
COMMAND_FIELDS = {
    'create': {'players'},
    'teams': {'groups'},
    'next': {'teams'},
    'goal': {'team', 'author', 'assist', 'own', 'index'},
    'edit': {'team', 'author', 'assist', 'own', 'index'},
    'undo': {'index'},
    'card': {'team', 'player', 'color'},
    'uncard': {'index'},
}
SETUP_ACTIONS = ('create', 'teams')  # exigem conexão: não entram na fila offline


class Login(BaseModel):
    model_config = ConfigDict(extra='forbid')
    username: str = Field(max_length=100)
    password: str = Field(max_length=256)


class PlayerInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    name: str = Field(min_length=1, max_length=100)
    nickname: str = Field(min_length=1, max_length=60)
    position: Literal['linha', 'goleiro']
    photo: HttpUrl | None = None
    active: bool = True

    @field_validator('photo')
    @classmethod
    def https_photo(cls, value):
        if value is not None and (value.scheme != 'https' or len(str(value)) > PHOTO_MAX_LENGTH):
            raise ValueError('A foto precisa ser um endereço https:// com até 2048 caracteres')
        return value


class Command(BaseModel):
    """Comando da partida ao vivo. command_id e at permitem reenviar a fila offline sem duplicar."""
    model_config = ConfigDict(extra='forbid')
    action: Literal['create', 'teams', 'next', 'start', 'pause', 'resume', 'end', 'goal', 'edit', 'undo',
                    'card', 'uncard', 'close', 'expire']
    version: StrictInt = Field(default=0, ge=0, le=MAX_INT)
    night_id: StrictInt | None = Field(default=None, ge=1)
    command_id: str | None = Field(default=None, max_length=80)
    at: float | None = Field(default=None, allow_inf_nan=False)
    payload: dict = Field(default_factory=dict)

    @model_validator(mode='after')
    def validate_command(self):
        if set(self.payload) - COMMAND_FIELDS.get(self.action, set()):
            raise ValueError('Campos de comando desconhecidos')
        if self.action in SETUP_ACTIONS:
            if self.at is not None or self.command_id is not None:
                raise ValueError('Configuração exige conexão')
            return self
        if self.night_id is None or self.command_id is None or self.at is None:
            raise ValueError('Identificação e horário obrigatórios')
        if str(UUID(self.command_id)) != self.command_id:
            raise ValueError('Identificador inválido')
        return self


class VoteInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    player: StrictInt = Field(ge=1, le=MAX_INT)


class HistoryChange(BaseModel):
    """Correção de uma noite encerrada: editar gol, apagar gol ou apagar partida."""
    model_config = ConfigDict(extra='forbid')
    version: StrictInt = Field(ge=1)
    match: StrictInt = Field(ge=0)
    action: Literal['edit', 'undo', 'goal', 'delete']
    index: StrictInt | None = None
    team: StrictInt | None = None
    author: StrictInt | None = None
    assist: StrictInt | None = None
    own: StrictBool = False


class ResetHistory(BaseModel):
    """Pedido para zerar a temporada; exige digitar ZERAR e as versões atuais das noites."""
    model_config = ConfigDict(extra='forbid')
    confirmation: Literal['ZERAR']
    versions: dict[str, StrictInt]

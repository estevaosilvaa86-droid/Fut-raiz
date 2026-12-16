import json, logging

class JsonFormatter(logging.Formatter):
    """Uma linha JSON por evento. Nunca registre senha, token ou nome completo."""
    def format(self, record):
        data={'time':self.formatTime(record,'%Y-%m-%dT%H:%M:%S%z'),'level':record.levelname,'event':record.getMessage()}
        data.update(getattr(record,'fields',{}))
        if record.exc_info: data['error']=self.formatException(record.exc_info)
        return json.dumps(data,ensure_ascii=False,default=str)

def get_logger():
    logger=logging.getLogger('fut-raiz')
    if not logger.handlers:
        handler=logging.StreamHandler();handler.setFormatter(JsonFormatter())
        logger.addHandler(handler);logger.setLevel(logging.INFO);logger.propagate=False
    return logger

from fastapi import APIRouter, Request, Response
from app.services.webhook_service import handle_webhook

router = APIRouter()

@router.post("/webhook")
async def webhook_handler(request: Request):
    payload = await request.json()
    await handle_webhook(payload)

    return Response(status_code=200, content="OK")


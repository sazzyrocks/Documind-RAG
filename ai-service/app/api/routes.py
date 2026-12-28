from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse

from app.core.config import Settings, get_settings
from app.models.rag import (
    DeleteDocumentResponse,
    HealthResponse,
    IngestResponse,
    QueryRequest,
    QueryResponse,
)
from app.rag.embeddings import EmbeddingError
from app.rag.llm_client import LLMError
from app.rag.service import RAGService

router = APIRouter()


def get_rag_service(request: Request) -> RAGService:
    return request.app.state.rag_service


def verify_internal_key(
    x_internal_api_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    if settings.internal_api_key and x_internal_api_key != settings.internal_api_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal API key.",
        )


@router.get("/health", response_model=HealthResponse, tags=["system"])
async def health(service: RAGService = Depends(get_rag_service)) -> HealthResponse:
    return await service.health()


@router.post(
    "/ingest",
    response_model=IngestResponse,
    tags=["documents"],
    dependencies=[Depends(verify_internal_key)],
)
async def ingest(
    file: UploadFile = File(...),
    document_id: str | None = Form(default=None),
    service: RAGService = Depends(get_rag_service),
) -> IngestResponse:
    content = await file.read()
    try:
        return await service.ingest(
            filename=file.filename or "untitled",
            content=content,
            document_id=document_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except EmbeddingError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.delete(
    "/documents/{document_id}",
    response_model=DeleteDocumentResponse,
    tags=["documents"],
    dependencies=[Depends(verify_internal_key)],
)
def delete_document(
    document_id: str,
    service: RAGService = Depends(get_rag_service),
) -> DeleteDocumentResponse:
    service.delete_document(document_id)
    return DeleteDocumentResponse(document_id=document_id, deleted=True)


@router.post(
    "/query",
    response_model=QueryResponse,
    tags=["rag"],
    dependencies=[Depends(verify_internal_key)],
)
async def query(
    payload: QueryRequest,
    service: RAGService = Depends(get_rag_service),
) -> QueryResponse:
    try:
        return await service.query(
            payload.question,
            document_ids=payload.document_ids,
            history=payload.history,
            top_k=payload.top_k,
            model=payload.model,
        )
    except (EmbeddingError, LLMError) as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/query/stream",
    tags=["rag"],
    dependencies=[Depends(verify_internal_key)],
)
async def query_stream(
    payload: QueryRequest,
    service: RAGService = Depends(get_rag_service),
) -> StreamingResponse:
    generator = service.query_stream(
        payload.question,
        document_ids=payload.document_ids,
        history=payload.history,
        top_k=payload.top_k,
        model=payload.model,
    )
    return StreamingResponse(
        generator,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )

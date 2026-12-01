'use client'
import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { supabase } from "@/lib/supabaseClient"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
    CheckCircle2, AlertCircle, Clock, DownloadCloud,
    Undo2, AlertTriangle, UploadCloud, Paperclip, XCircle, User, FastForward, RotateCcw
} from "lucide-react"
import { getDisplayStatus, getNovaLocacaoStage, NOVA_LOCACAO_STAGES, REEMBOLSO_SETORES } from "@/lib/ticketPhases"
import { formatHoraAbertura } from "@/lib/utils"
import NovaLocacaoTracker from "@/components/ticket/NovaLocacaoTracker"
import NovaLocacaoStageForm from "@/components/ticket/NovaLocacaoStageForm"
import HistoricoEstagiosTimeline from "@/components/ticket/HistoricoEstagiosTimeline"

// Rótulos dos documentos enviados na abertura da Nova Locação (Estágio 1)
const DOCUMENTOS_ESTAGIO1_LABELS: Record<string, string> = {
  proposta_locacao: "Proposta de Locação",
  contrato_social: "Contrato Social",
  ie_documento: "IE (Inscrição Estadual)",
  ficha_cadastro: "Ficha de Cadastro",
}

export default function TicketDetails() {
  const params = useParams()
  const router = useRouter()
  const [ticket, setTicket] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [currentUserName, setCurrentUserName] = useState("Usuário")
  const [userRole, setUserRole] = useState("")
  const [userDepartmentName, setUserDepartmentName] = useState<string | null>(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [selectedItemIndex, setSelectedItemIndex] = useState<number | null>(null)
  const [resolutionData, setResolutionData] = useState({ valor: '', oc: '', previsao: '' })
  const [arquivoBaixa, setArquivoBaixa] = useState<File | null>(null)

  const [modalItemReturnOpen, setModalItemReturnOpen] = useState(false)
  const [itemReturnReason, setItemReturnReason] = useState("")

  const [returnModalOpen, setReturnModalOpen] = useState(false)
  const [returnReason, setReturnReason] = useState("")

  const [globalResolveModalOpen, setGlobalResolveModalOpen] = useState(false)
  const [arquivoGlobal, setArquivoGlobal] = useState<File | null>(null)
  const [obsGlobal, setObsGlobal] = useState("")
  const [numeroNfRemessa, setNumeroNfRemessa] = useState("")
  const [docReferenciaIdx, setDocReferenciaIdx] = useState("")

  const [registroNFModalOpen, setRegistroNFModalOpen] = useState(false)
  const [docNFIdx, setDocNFIdx] = useState("")
  const [obsRegistroNF, setObsRegistroNF] = useState("")

  const [novaNotaAcompanhamento, setNovaNotaAcompanhamento] = useState("")

  const [currentUserId, setCurrentUserId] = useState("")
  // Nova Locação: fase para onde o ticket é devolvido (ticket #2484)
  const [faseDevolucao, setFaseDevolucao] = useState("")
  // Ajuste de anexos enquanto o ticket está devolvido (ticket #2484)
  const [arquivosAjuste, setArquivosAjuste] = useState<File[]>([])
  const [slotAjuste, setSlotAjuste] = useState("geral")
  const [salvandoAnexos, setSalvandoAnexos] = useState(false)
  // Correção de status pelo admin (ticket #2485)
  const [statusCorrecao, setStatusCorrecao] = useState("")
  const [faseCorrecao, setFaseCorrecao] = useState("")
  const [motivoCorrecao, setMotivoCorrecao] = useState("")

  useEffect(() => {
    async function fetchData() {
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        setCurrentUserId(user.id)
        const nome = user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || "Usuário"
        setCurrentUserName(nome.replace(/[._]/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase()))

        const { data: profile } = await supabase
          .from('profiles')
          .select('role, department_id')
          .eq('id', user.id)
          .single()

        if (profile) {
          setUserRole(profile.role || "")
          if (profile.department_id) {
            const { data: dept } = await supabase
              .from('departments')
              .select('name')
              .eq('id', profile.department_id)
              .single()
            setUserDepartmentName(dept?.name || null)
          }
        }
      }

      if (!params.id) return
      
      const { data, error } = await supabase
        .from('tickets')
        .select('*')
        .eq('id', params.id)
        .single()

      if (error) {
        console.error("Erro ao buscar ticket:", error)
      } else {
        setTicket(data)
      }
      setLoading(false)
    }
    fetchData()
  }, [params.id])

  const sanitizeFileName = (name: string) => {
    return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '_').replace(/[^a-zA-Z0-9._-]/g, '')
  }

  async function uploadFile(file: File) {
      const nomeLimpo = sanitizeFileName(file.name)
      const nomeArquivoUnico = `${Date.now()}-${nomeLimpo}`
      const { error } = await supabase.storage.from('anexos').upload(nomeArquivoUnico, file)
      if (error) throw new Error("Erro no upload: " + error.message)
      const { data } = supabase.storage.from('anexos').getPublicUrl(nomeArquivoUnico)
      return { url: data.publicUrl, nome: nomeLimpo }
  }

  const podeAgirNaFase = (setorDaFase: string | string[]) =>
      userRole === 'admin' || (!!userDepartmentName && ([] as string[]).concat(setorDaFase).includes(userDepartmentName))

  // Ao enviar a OV para emissão, abre sozinho o chamado da NF de remessa para
  // o Faturamento e devolve o id para amarrar os dois chamados (ticket #1914).
  async function criarTicketEmissaoRemessa(ov: { nome: string; url: string }) {
      const cd = ticket.custom_data || {}
      const cliente = cd.cliente || 'Cliente'
      const estagio4 = cd.estagio_4 || {}

      const { data: novoTicket, error } = await supabase.from('tickets').insert({
          title: `Doc: Remessa Locação - ${cliente} (Locação #${ticket.id})`,
          description: `Emissão da NF de remessa da locação #${ticket.id}.\nCliente: ${cliente}${cd.cnpj ? ` | CNPJ: ${cd.cnpj}` : ''}${estagio4.valor_frete ? ` | Frete: ${estagio4.valor_frete} (${estagio4.tipo_frete || '-'})` : ''}\nA OV está anexada neste chamado.`,
          priority: ticket.priority || 'media',
          category: 'Emissão de Documento',
          status: 'aberto',
          user_id: ticket.user_id,
          requester_name: currentUserName,
          custom_data: {
              tipo_emissao: 'Remessa Locação',
              origem: 'nova_locacao',
              locacao_ticket_id: ticket.id,
              cliente,
              cnpj: cd.cnpj,
              prioridade: ticket.priority || 'media',
              anexos: [ov],
              nome_arquivo_anexo: ov.nome,
              url_arquivo_anexo: ov.url,
          },
      }).select('id').single()

      if (error) {
          alert("Atenção: a fase avançou, mas não foi possível abrir o chamado de emissão para o Faturamento: " + error.message)
          return null
      }

      return novoTicket?.id ?? null
  }

  // --- LÓGICA GENÉRICA DE AVANÇO DE FASE (NOVA LOCAÇÃO - 11 FASES) ---
  async function avancarFase(dadosEstagio: any, chaveEstagio: string | null, anexosEstagio?: Array<{ nome: string; url: string; campo?: string }>, nextFase?: number) {
      if (!ticket) return

      const faseAtual = ticket.custom_data?.fase_atual || 1
      const stageDef = getNovaLocacaoStage(ticket)
      const novaFase = nextFase ?? (faseAtual + 1)

      const novoHistorico = [
          ...(ticket.custom_data?.historico_estagios || []),
          {
              fase: faseAtual,
              label: stageDef.label,
              data: new Date().toISOString(),
              usuario: currentUserName,
              dados: dadosEstagio,
              anexos: anexosEstagio || [],
          }
      ]

      const novoCustomData: any = {
          ...ticket.custom_data,
          fase_atual: Math.min(novaFase, NOVA_LOCACAO_STAGES.length),
          historico_estagios: novoHistorico,
      }

      if (chaveEstagio) {
          novoCustomData[chaveEstagio] = dadosEstagio
      }

      // Saída da Preparação Interna: a OV vai para o Faturamento em um chamado
      // próprio de Emissão de Documento, criado automaticamente.
      if (ticket.category === "Nova Locação" && dadosEstagio?.upload_ov && !novoCustomData.emissao_ticket_id) {
          const emissaoId = await criarTicketEmissaoRemessa(dadosEstagio.upload_ov)
          if (emissaoId) {
              novoCustomData.emissao_ticket_id = emissaoId
          }
      }

      const novoStatus = novaFase > NOVA_LOCACAO_STAGES.length
          ? 'resolvido'
          : (ticket.status === 'aberto' ? 'em_andamento' : ticket.status)

      const { error } = await supabase.from('tickets').update({ custom_data: novoCustomData, status: novoStatus }).eq('id', ticket.id)

      if (!error) {
          setTicket({ ...ticket, custom_data: novoCustomData, status: novoStatus })
          if (novoStatus === 'resolvido') {
              alert("Locação concluída e baixada com sucesso!")
              router.push('/dashboard')
          } else if (novoCustomData.emissao_ticket_id && !ticket.custom_data?.emissao_ticket_id) {
              alert(`Fase avançada! Chamado #${novoCustomData.emissao_ticket_id} aberto para o Faturamento emitir a NF de remessa.`)
          } else {
              alert("Fase avançada com sucesso!")
          }
      } else {
          alert("Erro ao avançar fase: " + error.message)
      }
  }

  const abrirModalBaixa = (index: number) => {
    setSelectedItemIndex(index)
    setResolutionData({ valor: '', oc: '', previsao: '' }) 
    setArquivoBaixa(null) 
    setModalOpen(true)
  }

  const confirmarBaixaItem = async () => {
    if (selectedItemIndex === null || !ticket) return
    if (ticket.category === 'Cotação' && !resolutionData.valor) return alert("Informe o preço!")
    if (ticket.category === 'Compra' && (!resolutionData.oc || !resolutionData.previsao)) return alert("Informe OC e Previsão!")

    try {
        let dadosArquivo = null
        if (arquivoBaixa) dadosArquivo = await uploadFile(arquivoBaixa)

        const chaveItens = ticket.category === 'Baixa Revenda' ? 'itens_baixa' : 'itens_tabela'
        const novosItens = [...(ticket.custom_data[chaveItens] || [])]
        novosItens[selectedItemIndex] = {
            ...novosItens[selectedItemIndex],
            status: 'concluido',
            resolucao: {
                data_baixa: new Date().toISOString(),
                responsavel: currentUserName,
                ...resolutionData,
                arquivo: dadosArquivo
            }
        }

        const todosProcessados = novosItens.every((item: any) => item.status === 'concluido' || item.status === 'devolvido')
        const todosDevolvidos = novosItens.every((item: any) => item.status === 'devolvido')

        const novoStatusTicket = todosProcessados
            ? (todosDevolvidos ? 'devolvida' : 'resolvido')
            : 'em_andamento'

        const novoCustomData = { ...ticket.custom_data, [chaveItens]: novosItens }

        const { error } = await supabase.from('tickets').update({ custom_data: novoCustomData, status: novoStatusTicket }).eq('id', ticket.id)

        if (!error) {
            setTicket({ ...ticket, custom_data: novoCustomData, status: novoStatusTicket })
            setModalOpen(false)
            alert(todosProcessados ? "Todos os itens processados. Chamado finalizado!" : "Item baixado com sucesso!")
            if(todosProcessados) router.push('/dashboard')
        } else {
            alert("Erro ao salvar.")
        }
    } catch (err: any) { alert(err.message) }
  }

  const abrirModalDevolucaoItem = (index: number) => {
      setSelectedItemIndex(index)
      setItemReturnReason("")
      setModalItemReturnOpen(true)
  }

  const confirmarDevolucaoItem = async () => {
      if (selectedItemIndex === null || !ticket) return
      if (!itemReturnReason.trim()) return alert("Informe o motivo da devolução deste item.")

      try {
        const chaveItens = ticket.category === 'Baixa Revenda' ? 'itens_baixa' : 'itens_tabela'
        const novosItens = [...(ticket.custom_data[chaveItens] || [])]
        novosItens[selectedItemIndex] = {
            ...novosItens[selectedItemIndex],
            status: 'devolvido',
            resolucao: {
                data_baixa: new Date().toISOString(),
                motivo_devolucao: itemReturnReason,
                responsavel: currentUserName
            }
        }

        const todosProcessados = novosItens.every((item: any) => item.status === 'concluido' || item.status === 'devolvido')
        const todosDevolvidos = novosItens.every((item: any) => item.status === 'devolvido')

        const novoStatusTicket = todosProcessados
            ? (todosDevolvidos ? 'devolvida' : 'resolvido')
            : 'em_andamento'

        const novoCustomData = { ...ticket.custom_data, [chaveItens]: novosItens }

        const { error } = await supabase.from('tickets').update({ custom_data: novoCustomData, status: novoStatusTicket }).eq('id', ticket.id)

        if (!error) {
            setTicket({ ...ticket, custom_data: novoCustomData, status: novoStatusTicket })
            setModalItemReturnOpen(false)
            alert("Item marcado como devolvido.")
            if(todosProcessados) router.push('/dashboard')
        } else {
            alert("Erro ao salvar.")
        }

      } catch (err: any) { alert(err.message) }
  }

  const handleOpenGlobalResolve = () => {
      setObsGlobal("")
      setArquivoGlobal(null)
      setDocReferenciaIdx("")
      setNumeroNfRemessa("")
      setGlobalResolveModalOpen(true)
  }

  // --- LÓGICA DE AVANÇAR FASE (GESTAO DE CONTRATO -> FATURAMENTO) ---
  const confirmarAvancoFase = async () => {
      try {
          const novoCustomData = {
              ...ticket.custom_data,
              fase_atual: 2,
              responsavel_fase1: currentUserName,
              data_fase1: new Date().toISOString()
          }

          const { error } = await supabase.from('tickets').update({ custom_data: novoCustomData }).eq('id', ticket.id)

          if (!error) {
              setTicket({ ...ticket, custom_data: novoCustomData })
              alert("Gestão de Contratos validada com sucesso! O chamado avançou para a Fase 2 (Faturamento).")
          } else {
              alert("Erro ao avançar fase.")
          }
      } catch (err: any) { alert(err.message) }
  }

  // --- FASE 1 DO REEMBOLSO: registra a NF e avança para em_andamento ---
  async function confirmarRegistroNF() {
    if (docNFIdx === "") return alert("Selecione qual anexo é a Nota Fiscal de referência.")
    const anexosTicket = ticket.custom_data?.anexos || []
    const anexoUnicoTicket = ticket.custom_data?.url_arquivo_anexo
        ? [{ nome: ticket.custom_data.nome_arquivo_anexo || 'Arquivo', url: ticket.custom_data.url_arquivo_anexo }]
        : []
    const listaAnexos = anexosTicket.length > 0 ? anexosTicket : anexoUnicoTicket
    const docNF = listaAnexos[Number(docNFIdx)]
    const novoCustomData = {
        ...ticket.custom_data,
        doc_referencia_nf: docNF,
        fase_atual: 2,
        responsavel_fase1: currentUserName,
        data_fase1: new Date().toISOString(),
        ...(obsRegistroNF ? { obs_fase1: obsRegistroNF } : {})
    }
    const { error } = await supabase.from('tickets').update({ status: 'em_andamento', custom_data: novoCustomData }).eq('id', ticket.id)
    if (!error) {
        setTicket({ ...ticket, status: 'em_andamento', custom_data: novoCustomData })
        setRegistroNFModalOpen(false)
        alert("NF registrada! O chamado avançou para a Fase 2 – Em Processamento.")
    } else {
        alert("Erro ao registrar NF: " + error.message)
    }
  }

  // --- COMPRA / COTAÇÃO / SEPARAÇÃO: o atendente sinaliza que já começou (tickets #2098, #2406) ---
  async function iniciarAtendimento(chave: string) {
    const novoCustomData = {
        ...ticket.custom_data,
        [chave]: { responsavel: currentUserName, data: new Date().toISOString() }
    }
    const { error } = await supabase.from('tickets').update({ status: 'em_andamento', custom_data: novoCustomData }).eq('id', ticket.id)
    if (!error) {
        setTicket({ ...ticket, status: 'em_andamento', custom_data: novoCustomData })
    } else {
        alert("Erro ao iniciar atendimento: " + error.message)
    }
  }

  // Notas de acompanhamento (onde está cotando, fornecedores...), visíveis a todos.
  async function adicionarNotaAcompanhamento() {
    const texto = novaNotaAcompanhamento.trim()
    if (!texto) return
    const novoCustomData = {
        ...ticket.custom_data,
        acompanhamento: [
            ...(ticket.custom_data?.acompanhamento || []),
            { texto, autor: currentUserName, data: new Date().toISOString() }
        ]
    }
    const { error } = await supabase.from('tickets').update({ custom_data: novoCustomData }).eq('id', ticket.id)
    if (!error) {
        setTicket({ ...ticket, custom_data: novoCustomData })
        setNovaNotaAcompanhamento("")
    } else {
        alert("Erro ao salvar observação: " + error.message)
    }
  }

  // --- LÓGICA DE CONCLUIR DEFINITIVO (FASE 2 E GERAL) ---
  // O anexo comprobatório é opcional: fica a critério do atendente (ticket #1904).
  async function confirmarResolucaoGlobal() {
    // Chamado aberto automaticamente por uma Nova Locação: o número da NF de
    // remessa volta para o chamado de locação (ticket #1914).
    if (isEmissaoDeLocacao && !numeroNfRemessa.trim()) {
        return alert("Informe o número da NF de remessa emitida.")
    }

    try {
        let dadosArquivo = null
        if (arquivoGlobal) dadosArquivo = await uploadFile(arquivoGlobal)

        const docReferenciaNf = ticket.category === "Solicitação de Reembolso" && docReferenciaIdx !== ""
            ? listaExibicao[Number(docReferenciaIdx)]
            : undefined

        const novoCustomData = {
            ...ticket.custom_data,
            ...(docReferenciaNf ? { doc_referencia_nf: docReferenciaNf } : {}),
            ...(isEmissaoDeLocacao ? { numero_nf_remessa: numeroNfRemessa.trim() } : {}),
            resolucao_global: {
                data_resolucao: new Date().toISOString(),
                obs: obsGlobal,
                arquivo: dadosArquivo,
                responsavel: currentUserName
            }
        }

        const { error } = await supabase.from('tickets').update({ status: 'resolvido', custom_data: novoCustomData }).eq('id', ticket.id)

        if (!error) {
            setTicket({ ...ticket, status: 'resolvido', custom_data: novoCustomData })
            setGlobalResolveModalOpen(false)
            alert("Chamado resolvido com sucesso!")
            router.push('/dashboard')
        } else {
            alert("Erro ao salvar resolução.")
        }
    } catch (err: any) { alert(err.message) }
  }

  async function confirmarDevolucaoGlobal() {
      if (!returnReason.trim()) return alert("Por favor, explique o motivo da devolução.")

      const novoCustomData: any = {
        ...ticket.custom_data,
        motivo_devolucao: returnReason,
        responsavel_devolucao: currentUserName
      }

      if (ticket.category === 'Nova Locação') {
          // A fase escolhida define qual área corrige e reabre o chamado (ticket #2484)
          novoCustomData.devolucao_estagio = Number(faseDevolucao) || ticket.custom_data?.fase_atual || 1
          novoCustomData.status_anterior_devolucao = ticket.status
      }

      const { error } = await supabase.from('tickets').update({ status: 'devolvida', custom_data: novoCustomData }).eq('id', ticket.id)

      if (!error) {
          setTicket({ ...ticket, status: 'devolvida', custom_data: novoCustomData })
          setReturnModalOpen(false)
          setReturnReason("")
          alert("Solicitação devolvida ao solicitante.")
      } else {
          alert("Erro ao devolver.")
      }
  }

  // --- REABERTURA (NOVA LOCAÇÃO): volta o ticket à fase de onde foi devolvido ---
  async function confirmarReabertura() {
      if (!ticket) return

      const novoCustomData = { ...ticket.custom_data }
      delete novoCustomData.motivo_devolucao
      delete novoCustomData.responsavel_devolucao
      const novoStatus = novoCustomData.status_anterior_devolucao || 'em_andamento'
      // Volta para a fase escolhida na devolução (pode ser anterior à fase em que estava)
      if (novoCustomData.devolucao_estagio) novoCustomData.fase_atual = novoCustomData.devolucao_estagio
      delete novoCustomData.devolucao_estagio
      delete novoCustomData.status_anterior_devolucao

      const { error } = await supabase.from('tickets').update({ status: novoStatus, custom_data: novoCustomData }).eq('id', ticket.id)

      if (!error) {
          setTicket({ ...ticket, status: novoStatus, custom_data: novoCustomData })
          alert("Chamado reaberto. Edite e avance a fase novamente.")
      } else {
          alert("Erro ao reabrir o chamado.")
      }
  }

  // --- AJUSTE DE ANEXOS COM O TICKET DEVOLVIDO (ticket #2484) ---
  // Remover só tira o arquivo da lista do chamado; o arquivo continua no armazenamento.
  async function salvarAjusteAnexos(novoCustomData: any, descricao: string) {
      novoCustomData.ajustes_anexos = [
          ...(ticket.custom_data?.ajustes_anexos || []),
          { descricao, usuario: currentUserName, data: new Date().toISOString() }
      ]
      const { error } = await supabase.from('tickets').update({ custom_data: novoCustomData }).eq('id', ticket.id)
      if (!error) {
          setTicket({ ...ticket, custom_data: novoCustomData })
      } else {
          alert("Erro ao salvar anexos: " + error.message)
      }
      return !error
  }

  async function adicionarAnexosAjuste() {
      if (arquivosAjuste.length === 0) return
      setSalvandoAnexos(true)
      try {
          const enviados = []
          for (const arquivo of arquivosAjuste) enviados.push(await uploadFile(arquivo))

          const cd: any = { ...ticket.custom_data }
          if (slotAjuste === 'geral') {
              cd.anexos = [...listaExibicao, ...enviados]
              cd.nome_arquivo_anexo = cd.anexos[0]?.nome || ""
              cd.url_arquivo_anexo = cd.anexos[0]?.url || ""
          } else {
              const docs = { ...(cd.documentos_estagio1 || {}) }
              const atual = docs[slotAjuste]
              docs[slotAjuste] = [...(Array.isArray(atual) ? atual : atual ? [atual] : []), ...enviados]
              cd.documentos_estagio1 = docs
          }
          if (await salvarAjusteAnexos(cd, `Adicionou ${enviados.map(e => e.nome).join(', ')}`)) setArquivosAjuste([])
      } catch (err: any) { alert(err.message) }
      setSalvandoAnexos(false)
  }

  async function removerAnexoAjuste(slot: string, idx: number) {
      const cd: any = { ...ticket.custom_data }
      let removido: any
      if (slot === 'geral') {
          const lista = [...listaExibicao]
          removido = lista.splice(idx, 1)[0]
          cd.anexos = lista
          cd.nome_arquivo_anexo = lista[0]?.nome || ""
          cd.url_arquivo_anexo = lista[0]?.url || ""
      } else {
          const docs = { ...(cd.documentos_estagio1 || {}) }
          const lista = Array.isArray(docs[slot]) ? [...docs[slot]] : docs[slot] ? [docs[slot]] : []
          removido = lista.splice(idx, 1)[0]
          docs[slot] = lista
          cd.documentos_estagio1 = docs
      }
      await salvarAjusteAnexos(cd, `Removeu ${removido?.nome || 'arquivo'}`)
  }

  // --- CORREÇÃO DE STATUS PELO ADMIN (ticket #2485) ---
  // Desfaz finalização/devolução feita por engano e, na Nova Locação, ajusta a fase.
  async function aplicarCorrecaoStatus() {
      if (!statusCorrecao) return alert("Escolha o novo status.")
      if (!motivoCorrecao.trim()) return alert("Informe o motivo da correção.")

      const cd: any = { ...ticket.custom_data }
      const registro: any = {
          de: ticket.status, para: statusCorrecao,
          motivo: motivoCorrecao.trim(), usuario: currentUserName, data: new Date().toISOString(),
      }

      if (ticket.status === 'devolvida' && statusCorrecao !== 'devolvida') {
          registro.devolucao_desfeita = { motivo: cd.motivo_devolucao, responsavel: cd.responsavel_devolucao }
          delete cd.motivo_devolucao
          delete cd.responsavel_devolucao
          delete cd.devolucao_estagio
          delete cd.status_anterior_devolucao
      }
      if (ticket.status === 'resolvido' && statusCorrecao !== 'resolvido') {
          registro.resolucao_desfeita = cd.resolucao_global
          delete cd.resolucao_global
      }
      if (statusCorrecao === 'resolvido' && ticket.status !== 'resolvido') {
          cd.resolucao_global = {
              data_resolucao: new Date().toISOString(),
              obs: `Finalizado por correção do admin: ${motivoCorrecao.trim()}`,
              arquivo: null,
              responsavel: currentUserName,
          }
      }
      if (isNovaLocacao && faseCorrecao && Number(faseCorrecao) !== (cd.fase_atual || 1)) {
          registro.fase_de = cd.fase_atual || 1
          registro.fase_para = Number(faseCorrecao)
          cd.fase_atual = Number(faseCorrecao)
      }
      cd.correcoes_status = [...(cd.correcoes_status || []), registro]

      const { error } = await supabase.from('tickets').update({ status: statusCorrecao, custom_data: cd }).eq('id', ticket.id)
      if (!error) {
          setTicket({ ...ticket, status: statusCorrecao, custom_data: cd })
          setStatusCorrecao("")
          setFaseCorrecao("")
          setMotivoCorrecao("")
      } else {
          alert("Erro ao corrigir status: " + error.message)
      }
  }

  const formatKey = (key: string) => key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())

  if (loading) return <div className="flex h-screen items-center justify-center animate-pulse">Carregando...</div>
  if (!ticket) return <div className="p-10 text-center text-red-500 font-bold">Ticket não encontrado.</div>

  const itensTabela = ticket.custom_data?.itens_tabela
  const isBaixaRevenda = ticket.category === "Baixa Revenda"
  const itensBaixa: any[] = ticket.custom_data?.itens_baixa || []
  const anexos = ticket.custom_data?.anexos || []
  const anexoUnico = ticket.custom_data?.url_arquivo_anexo ? [{ nome: ticket.custom_data.nome_arquivo_anexo || 'Arquivo', url: ticket.custom_data.url_arquivo_anexo }] : []
  const listaExibicao = anexos.length > 0 ? anexos : anexoUnico

  const todosItens = isBaixaRevenda ? itensBaixa : (itensTabela || [])
  const pendencias = todosItens.filter((i: any) => i.status !== 'concluido' && i.status !== 'devolvido').length
  const resolucaoGlobal = ticket.custom_data?.resolucao_global

  const isDevolucaoLocacao = ticket.category === "Devolução Locação"
  const isReembolso = ticket.category === "Solicitação de Reembolso"
  const isNovaLocacao = ticket.category === "Nova Locação"
  const faseAtual = ticket.custom_data?.fase_atual || 1

  const isCompraCotacao = ticket.category === "Compra" || ticket.category === "Cotação"
  // Banner "aguardando início / em andamento" com o botão de iniciar atendimento
  const inicioConfig = isCompraCotacao ? {
      chave: 'inicio_cotacao', setor: 'Compras', botao: 'Iniciar Cotação',
      aguardando: 'Aguardando início da cotação', andamento: 'Cotação em andamento',
      dica: 'Ao começar a cotar, marque o chamado como em andamento para o solicitante acompanhar.',
  } : ticket.category === "Separação Peças Revenda" ? {
      chave: 'inicio_separacao', setor: 'Almoxarifado', botao: 'Iniciar Separação',
      aguardando: 'Aguardando início da separação', andamento: 'Separação em andamento',
      dica: 'Ao começar a separar as peças, marque o chamado como em andamento para o solicitante acompanhar.',
  } : null
  const inicioAtendimento = inicioConfig ? ticket.custom_data?.[inicioConfig.chave] : null
  const acompanhamento: any[] = ticket.custom_data?.acompanhamento || []
  const ticketAtivo = ticket.status !== 'resolvido' && ticket.status !== 'devolvida'

  // Chamado de emissão criado automaticamente a partir de uma Nova Locação
  const isEmissaoDeLocacao = ticket.custom_data?.origem === 'nova_locacao' && !!ticket.custom_data?.locacao_ticket_id

  const devolucaoEstagio = ticket.custom_data?.devolucao_estagio
  const podeReabrirNovaLocacao = isNovaLocacao && ticket.status === 'devolvida' && devolucaoEstagio &&
      podeAgirNaFase(NOVA_LOCACAO_STAGES[devolucaoEstagio - 1]?.setor)
  // Com a Nova Locação devolvida, a área da fase, quem abriu e o admin corrigem os anexos
  const podeAjustarAnexos = isNovaLocacao && ticket.status === 'devolvida' &&
      (podeReabrirNovaLocacao || userRole === 'admin' || (!!currentUserId && currentUserId === ticket.user_id))
  const docsEstagio1 = ticket.custom_data?.documentos_estagio1 || {}
  const slotsEstagio1 = Array.from(new Set([...Object.keys(DOCUMENTOS_ESTAGIO1_LABELS), ...Object.keys(docsEstagio1)]))
  const isAdmin = userRole === 'admin'
  const STATUS_CORRECAO = [
      { valor: 'aberto', label: 'Aberto' },
      { valor: 'em_andamento', label: 'Em Andamento' },
      { valor: 'resolvido', label: 'Finalizado' },
  ]

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-6">
      <Button variant="ghost" onClick={() => router.back()} className="hover:bg-gray-100">← Voltar</Button>

      <div className="flex flex-col md:flex-row justify-between gap-4">
        <div>
            <div className="flex items-center gap-3">
                <h1 className="text-3xl font-bold text-gray-900">Ticket #{ticket.id}</h1>
                <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase ${getDisplayStatus(ticket).colorClass}`}>
                    {getDisplayStatus(ticket).label}
                </span>
            </div>
            <p className="text-gray-500 mt-1 text-lg">{ticket.title}</p>
            {ticket.created_at && (
                <p className="text-sm text-gray-500 mt-1 flex items-center gap-1">
                    <Clock size={14}/> Aberto em {new Date(ticket.created_at).toLocaleDateString('pt-BR')} às {formatHoraAbertura(ticket.created_at)}
                </p>
            )}
        </div>
      </div>

      {/* PAINEL VISUAL DE PROGRESSO (NOVA LOCAÇÃO) */}
      {isNovaLocacao && <NovaLocacaoTracker ticket={ticket} />}

      {/* BANNER DE FASE (DEVOLUÇÃO LOCAÇÃO) */}
      {isDevolucaoLocacao && ticket.status !== 'resolvido' && ticket.status !== 'devolvida' && (
          <div className={`p-4 rounded shadow-sm border-l-4 ${faseAtual === 1 ? 'bg-amber-50 border-amber-500' : 'bg-blue-50 border-blue-500'}`}>
              <div className="flex items-start gap-3">
                  <FastForward className={faseAtual === 1 ? 'text-amber-600' : 'text-blue-600'} />
                  <div>
                      <h3 className={`font-bold ${faseAtual === 1 ? 'text-amber-800' : 'text-blue-800'}`}>
                          Fase Atual: {getDisplayStatus(ticket).label}
                      </h3>
                      <p className={`text-sm mt-1 ${faseAtual === 1 ? 'text-amber-900' : 'text-blue-900'}`}>
                          {faseAtual === 1
                              ? 'O setor de Contratos precisa validar as informações antes de liberar para o faturamento.'
                              : ticket.custom_data?.altera_contrato === 'NÃO'
                                  ? 'Devolução não altera contrato: veio direto para o Faturamento anexar o documento fiscal e concluir.'
                                  : 'Contrato validado! O setor de Faturamento deve anexar o documento fiscal para concluir.'}
                      </p>
                      {faseAtual === 2 && ticket.custom_data?.responsavel_fase1 && (
                          <p className="text-xs text-blue-700 mt-2 font-semibold">
                              ✓ Fase 1 validada e liberada por: {ticket.custom_data.responsavel_fase1}
                          </p>
                      )}
                  </div>
              </div>
          </div>
      )}

      {/* BANNER FASE 1 (REEMBOLSO: Aguardando entrada NF) */}
      {isReembolso && ticket.status === 'aberto' && (
          <div className="p-4 rounded shadow-sm border-l-4 bg-amber-50 border-amber-500">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                      <FastForward className="text-amber-600 mt-1 shrink-0" />
                      <div>
                          <h3 className="font-bold text-amber-800">Fase 1 — Aguardando Entrada de NF</h3>
                          <p className="text-sm mt-1 text-amber-900">
                              Identifique nos anexos qual documento é a Nota Fiscal de referência e registre para avançar para a Fase 2.
                          </p>
                      </div>
                  </div>
                  {podeAgirNaFase(REEMBOLSO_SETORES) && (
                      <Button
                          onClick={() => { setDocNFIdx(""); setObsRegistroNF(""); setRegistroNFModalOpen(true) }}
                          className="bg-amber-600 hover:bg-amber-700 text-white gap-2 font-bold shrink-0"
                      >
                          <CheckCircle2 size={16} /> Registrar NF Recebida
                      </Button>
                  )}
              </div>
          </div>
      )}

      {/* BANNER FASE 2 (REEMBOLSO: NF Registrada – Em Processamento) */}
      {isReembolso && ticket.status === 'em_andamento' && (
          <div className="p-4 rounded shadow-sm border-l-4 bg-indigo-50 border-indigo-500">
              <div className="flex items-start gap-3">
                  <FastForward className="text-indigo-600 mt-1 shrink-0" />
                  <div>
                      <h3 className="font-bold text-indigo-800">Fase 2 — NF Registrada, Em Processamento</h3>
                      {ticket.custom_data?.doc_referencia_nf && (
                          <p className="text-sm mt-1 text-indigo-900 flex items-center gap-1">
                              <Paperclip size={14}/> NF de referência: <a href={ticket.custom_data.doc_referencia_nf.url} target="_blank" rel="noopener noreferrer" className="underline font-semibold">{ticket.custom_data.doc_referencia_nf.nome}</a>
                          </p>
                      )}
                      {ticket.custom_data?.responsavel_fase1 && (
                          <p className="text-xs text-indigo-700 mt-1 font-semibold">
                              ✓ Fase 1 registrada por: {ticket.custom_data.responsavel_fase1}
                              {ticket.custom_data?.obs_fase1 && ` — "${ticket.custom_data.obs_fase1}"`}
                          </p>
                      )}
                      <p className="text-sm mt-2 text-indigo-900">Conclua o processamento do reembolso pelo botão abaixo.</p>
                  </div>
              </div>
          </div>
      )}

      {/* BANNER COMPRA / COTAÇÃO / SEPARAÇÃO: aguardando início ou em andamento */}
      {inicioConfig && ticketAtivo && (ticket.status === 'aberto' || inicioAtendimento) && (
          <div className={`p-4 rounded shadow-sm border-l-4 ${ticket.status === 'aberto' ? 'bg-amber-50 border-amber-500' : 'bg-yellow-50 border-yellow-500'}`}>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                      <Clock className={`mt-1 shrink-0 ${ticket.status === 'aberto' ? 'text-amber-600' : 'text-yellow-600'}`} />
                      {ticket.status === 'aberto' ? (
                          <div>
                              <h3 className="font-bold text-amber-800">{inicioConfig.aguardando}</h3>
                              <p className="text-sm mt-1 text-amber-900">{inicioConfig.dica}</p>
                          </div>
                      ) : (
                          <div>
                              <h3 className="font-bold text-yellow-800">{inicioConfig.andamento}</h3>
                              <p className="text-xs text-yellow-700 mt-1 font-semibold">
                                  Iniciada por {inicioAtendimento.responsavel} em {new Date(inicioAtendimento.data).toLocaleString('pt-BR')}
                              </p>
                          </div>
                      )}
                  </div>
                  {ticket.status === 'aberto' && podeAgirNaFase(inicioConfig.setor) && (
                      <Button onClick={() => iniciarAtendimento(inicioConfig.chave)} className="bg-amber-600 hover:bg-amber-700 text-white gap-2 font-bold shrink-0">
                          <FastForward size={16} /> {inicioConfig.botao}
                      </Button>
                  )}
              </div>
          </div>
      )}

      {ticket.status === 'devolvida' && ticket.custom_data?.motivo_devolucao && (
          <div className="bg-orange-50 border-l-4 border-orange-500 p-4 rounded shadow-sm">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex items-start gap-3">
                      <AlertTriangle className="text-orange-600 mt-1" />
                      <div>
                          <h3 className="font-bold text-orange-800">Solicitação Devolvida (Global)</h3>
                          <p className="text-orange-900 mt-1 font-medium">Motivo: "{ticket.custom_data.motivo_devolucao}"</p>
                          {isNovaLocacao && devolucaoEstagio && (
                              <p className="text-orange-800 text-sm mt-1">
                                  Devolvido para a fase {devolucaoEstagio}: <b>{NOVA_LOCACAO_STAGES[devolucaoEstagio - 1]?.label}</b> ({NOVA_LOCACAO_STAGES[devolucaoEstagio - 1]?.setor})
                              </p>
                          )}
                          {ticket.custom_data.responsavel_devolucao && (
                              <p className="text-orange-700 text-xs mt-2 flex items-center gap-1 font-semibold">
                                 <User size={14}/> Devolvido por: {ticket.custom_data.responsavel_devolucao}
                              </p>
                          )}
                      </div>
                  </div>
                  {podeReabrirNovaLocacao && (
                      <Button onClick={confirmarReabertura} className="bg-orange-600 hover:bg-orange-700 text-white gap-2 font-bold shrink-0">
                          <RotateCcw size={16} /> Reabrir e Editar
                      </Button>
                  )}
              </div>
          </div>
      )}

      {resolucaoGlobal && (
          <div className="bg-green-50 border-l-4 border-green-500 p-4 rounded shadow-sm">
              <div className="flex items-start gap-3">
                  <CheckCircle2 className="text-green-600 mt-1" />
                  <div>
                      <h3 className="font-bold text-green-800">Solicitação Resolvida/Concluída</h3>
                      {resolucaoGlobal.obs && <p className="text-green-900 mt-1">{resolucaoGlobal.obs}</p>}
                      {resolucaoGlobal.responsavel && (
                          <p className="text-green-700 text-xs mt-2 flex items-center gap-1 font-semibold">
                             <User size={14}/> Finalizado por: {resolucaoGlobal.responsavel}
                          </p>
                      )}
                      {ticket.custom_data?.doc_referencia_nf && (
                          <a href={ticket.custom_data.doc_referencia_nf.url} target="_blank" rel="noopener noreferrer"
                             className="flex items-center gap-1 text-green-700 text-xs mt-1 font-semibold underline w-fit">
                             <Paperclip size={14}/> Documento de referência (NF): {ticket.custom_data.doc_referencia_nf.nome}
                          </a>
                      )}
                      {resolucaoGlobal.arquivo && (
                          <div className="mt-3">
                              <a href={resolucaoGlobal.arquivo.url} target="_blank" rel="noopener noreferrer" 
                                 className="flex items-center gap-2 bg-white px-3 py-2 rounded border border-green-200 text-green-700 hover:bg-green-50 w-fit text-sm font-bold">
                                  <Paperclip size={16}/> Baixar Arquivo da Resolução ({resolucaoGlobal.arquivo.nome})
                              </a>
                          </div>
                      )}
                  </div>
              </div>
          </div>
      )}

      {/* AÇÃO DA FASE ATUAL (NOVA LOCAÇÃO) */}
      {isNovaLocacao && ticket.status !== 'resolvido' && ticket.status !== 'devolvida' && (
          <NovaLocacaoStageForm
              key={faseAtual}
              ticket={ticket}
              uploadFile={uploadFile}
              podeAgir={podeAgirNaFase(getNovaLocacaoStage(ticket).setor)}
              onAvancar={avancarFase}
          />
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-3 space-y-6">

            {ticket.status !== 'resolvido' && ticket.status !== 'devolvida' && todosItens.length > 0 && (
                <div className={`p-4 rounded-md flex items-center gap-3 ${pendencias > 0 ? 'bg-blue-50 border border-blue-200' : 'bg-green-50 border border-green-200'}`}>
                    {pendencias > 0 ? <Clock className="text-blue-500" /> : <CheckCircle2 className="text-green-500" />}
                    <div>
                        <p className="font-bold text-gray-800">{pendencias > 0 ? `Existem ${pendencias} itens pendentes.` : "Todos os itens foram processados."}</p>
                    </div>
                </div>
            )}

            <Card>
                <CardHeader>
                    <CardTitle>Detalhes da Solicitação</CardTitle>
                    <CardDescription>Solicitante: <b>{ticket.requester_name || 'Desconhecido'}</b> | Categoria: <b>{ticket.category}</b></CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                    <div className="bg-gray-50 p-4 rounded border">
                        <h3 className="text-xs font-bold text-gray-500 uppercase mb-2">Descrição Geral</h3>
                        <p className="whitespace-pre-wrap break-words">{ticket.description}</p>
                    </div>

                    {isBaixaRevenda && itensBaixa.length > 0 && (
                        <div className="border rounded overflow-hidden">
                            <div className="bg-rose-50 p-3 text-xs font-bold text-rose-800 border-b grid grid-cols-12 gap-4 items-center">
                                <div className="col-span-2">Código</div>
                                <div className="col-span-1 text-center">Qtd</div>
                                <div className="col-span-3">Requisição</div>
                                <div className="col-span-2">Data Req.</div>
                                <div className="col-span-2">Status</div>
                                <div className="col-span-2 text-center">Ação</div>
                            </div>
                            {itensBaixa.map((item: any, idx: number) => {
                                const isDone = item.status === 'concluido'
                                const isReturned = item.status === 'devolvido'
                                return (
                                    <div key={idx} className={`p-3 text-sm border-b grid grid-cols-12 gap-4 items-center ${isDone ? 'bg-green-50/50' : isReturned ? 'bg-orange-50/50' : 'hover:bg-gray-50'}`}>
                                        <div className="col-span-2 font-semibold text-gray-800">{item.codigo || '-'}</div>
                                        <div className="col-span-1 text-center font-bold bg-gray-100 rounded p-1">{item.quantidade || '-'}</div>
                                        <div className="col-span-3 text-gray-700">{item.requisicao || '-'}</div>
                                        <div className="col-span-2 text-xs text-gray-500">
                                            {item.data_requisicao ? new Date(item.data_requisicao + 'T00:00:00').toLocaleDateString('pt-BR') : '-'}
                                        </div>
                                        <div className="col-span-2 text-xs">
                                            {isDone && (
                                                <div className="text-green-700">
                                                    <span className="flex items-center gap-1 font-bold"><CheckCircle2 size={12}/> Baixado</span>
                                                    {item.resolucao?.responsavel && <span className="block text-[10px] text-green-600 font-bold mt-0.5 uppercase">{item.resolucao.responsavel}</span>}
                                                    {item.resolucao?.valor && <span className="block mt-1 italic">{item.resolucao.valor}</span>}
                                                </div>
                                            )}
                                            {isReturned && (
                                                <div className="text-orange-700">
                                                    <span className="flex items-center gap-1 font-bold"><Undo2 size={12}/> Devolvido</span>
                                                    {item.resolucao?.responsavel && <span className="block text-[10px] text-orange-600 font-bold mt-0.5 uppercase">{item.resolucao.responsavel}</span>}
                                                    <span className="block mt-1 italic">"{item.resolucao?.motivo_devolucao}"</span>
                                                </div>
                                            )}
                                            {!isDone && !isReturned && (
                                                <span className="flex items-center gap-1 text-orange-500 font-bold"><Clock size={12}/> Pendente</span>
                                            )}
                                        </div>
                                        <div className="col-span-2 text-center flex flex-col gap-2">
                                            {!isDone && !isReturned && ticket.status !== 'devolvida' && (
                                                <>
                                                    <Button size="sm" onClick={() => abrirModalBaixa(idx)} className="bg-black text-white hover:bg-gray-800 w-full h-7 text-xs">
                                                        Baixar
                                                    </Button>
                                                    <Button size="sm" onClick={() => abrirModalDevolucaoItem(idx)} className="bg-white border border-red-200 text-red-600 hover:bg-red-50 w-full h-7 text-xs">
                                                        Devolver
                                                    </Button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}

                    {!isBaixaRevenda && itensTabela && Array.isArray(itensTabela) && itensTabela.length > 0 && (
                        <div className="border rounded overflow-hidden">
                            <div className="bg-gray-100 p-3 text-xs font-bold text-gray-700 border-b grid grid-cols-12 gap-4 items-center">
                                <div className="col-span-1">Cód</div>
                                <div className="col-span-4">Descrição</div>
                                <div className="col-span-1 text-center">Qtd</div>
                                <div className="col-span-2">Detalhes</div>
                                <div className="col-span-2">Status / Resolução</div>
                                <div className="col-span-2 text-center">Ação</div>
                            </div>
                            {itensTabela.map((item: any, idx: number) => {
                                const isDone = item.status === 'concluido'
                                const isReturned = item.status === 'devolvido'
                                
                                return (
                                    <div key={idx} className={`p-3 text-sm border-b grid grid-cols-12 gap-4 items-center ${isDone ? 'bg-green-50/50' : isReturned ? 'bg-orange-50/50' : 'hover:bg-gray-50'}`}>
                                        <div className="col-span-1 text-gray-500 text-xs">{item.codigo || '-'}</div>
                                        <div className="col-span-4 font-medium break-words">{item.descricao}{item.pat && <span className="block text-xs text-gray-400">PAT: {item.pat}</span>}</div>
                                        <div className="col-span-1 text-center font-bold bg-gray-100 rounded p-1">{item.qtd}</div>
                                        <div className="col-span-2 text-xs text-gray-500 break-words">{item.aplicacao || '-'}</div>
                                        
                                        <div className="col-span-2 text-xs">
                                            {isDone && (
                                                <div className="text-green-700">
                                                    <span className="flex items-center gap-1 font-bold"><CheckCircle2 size={12}/> Concluído</span>
                                                    {item.resolucao?.responsavel && <span className="block text-[10px] text-green-600 font-bold mt-0.5 uppercase tracking-wide">por {item.resolucao.responsavel}</span>}
                                                    {item.resolucao?.valor && <span className="block mt-1">R$ {item.resolucao.valor}</span>}
                                                    {item.resolucao?.oc && <span className="block">OC: {item.resolucao.oc}</span>}
                                                    {item.resolucao?.arquivo && (
                                                        <a href={item.resolucao.arquivo.url} target="_blank" className="flex items-center gap-1 text-blue-600 underline mt-1"><Paperclip size={10}/> Anexo</a>
                                                    )}
                                                </div>
                                            )}
                                            {isReturned && (
                                                <div className="text-orange-700">
                                                    <span className="flex items-center gap-1 font-bold"><Undo2 size={12}/> Devolvido</span>
                                                    {item.resolucao?.responsavel && <span className="block text-[10px] text-orange-600 font-bold mt-0.5 uppercase tracking-wide">por {item.resolucao.responsavel}</span>}
                                                    <span className="block mt-1 italic">"{item.resolucao?.motivo_devolucao}"</span>
                                                </div>
                                            )}
                                            {!isDone && !isReturned && (
                                                <span className="flex items-center gap-1 text-orange-500 font-bold"><Clock size={12}/> Pendente</span>
                                            )}
                                        </div>

                                        <div className="col-span-2 text-center flex flex-col gap-2">
                                            {!isDone && !isReturned && ticket.status !== 'devolvida' && (
                                                <>
                                                    <Button size="sm" onClick={() => abrirModalBaixa(idx)} className="bg-black text-white hover:bg-gray-800 w-full h-7 text-xs">
                                                        Baixar
                                                    </Button>
                                                    <Button size="sm" onClick={() => abrirModalDevolucaoItem(idx)} className="bg-white border border-red-200 text-red-600 hover:bg-red-50 w-full h-7 text-xs">
                                                        Devolver
                                                    </Button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}

                    {ticket.custom_data && (
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                            {Object.entries(ticket.custom_data).map(([key, value]) => {
                                if (['description', 'prioridade', 'itens_tabela', 'itens_baixa', 'nome_arquivo_anexo', 'url_arquivo_anexo', 'motivo_devolucao', 'resolucao_global', 'responsavel_devolucao', 'anexos', 'fase_atual', 'responsavel_fase1', 'data_fase1', 'pats', 'doc_referencia_nf', 'historico_estagios', 'documentos_estagio1', 'devolucao_estagio', 'status_anterior_devolucao'].includes(key)) return null
                                if (!value || typeof value === 'object') return null
                                return (
                                    <div key={key} className="bg-white p-3 rounded border shadow-sm max-h-60 overflow-y-auto">
                                        <span className="block text-[10px] font-bold text-gray-400 uppercase">{formatKey(key)}</span>
                                        <span className="font-medium text-sm break-words whitespace-pre-wrap">{String(value)}</span>
                                    </div>
                                )
                            })}
                        </div>
                    )}

                    {listaExibicao.length > 0 && (
                        <div className="mt-4 p-4 bg-blue-50 border border-blue-100 rounded">
                            <div className="flex items-center gap-2 mb-3">
                                <div className="bg-blue-200 p-2 rounded text-blue-700"><DownloadCloud size={20}/></div>
                                <p className="text-sm font-bold text-blue-800 uppercase">Arquivos Anexados ({listaExibicao.length})</p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {listaExibicao.map((anexo: any, idx: number) => (
                                    <div key={idx} className="flex items-center justify-between bg-white p-2 rounded border border-blue-100 shadow-sm">
                                        <span className="text-sm text-gray-600 truncate max-w-[200px]">{anexo.nome}</span>
                                        <div className="flex gap-1 shrink-0">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                className="text-blue-700 border-blue-200 hover:bg-blue-50 h-8"
                                                onClick={() => window.open(anexo.url, '_blank')}
                                            >
                                                Baixar
                                            </Button>
                                            {podeAjustarAnexos && (
                                                <Button variant="outline" size="sm" title="Remover do chamado" className="text-red-600 border-red-200 hover:bg-red-50 h-8 w-8 p-0" onClick={() => removerAnexoAjuste('geral', idx)}>
                                                    <XCircle size={14} />
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {isNovaLocacao && ticket.custom_data?.documentos_estagio1 && (
                        <div className="mt-4 p-4 bg-amber-50 border border-amber-100 rounded">
                            <div className="flex items-center gap-2 mb-3">
                                <div className="bg-amber-200 p-2 rounded text-amber-700"><Paperclip size={20}/></div>
                                <p className="text-sm font-bold text-amber-800 uppercase">Documentos do Estágio 1 (Comercial)</p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {/* Cada tipo de documento pode ter mais de um arquivo;
                                    chamados antigos guardam um único objeto. */}
                                {Object.entries(ticket.custom_data.documentos_estagio1).map(([key, doc]: [string, any]) => {
                                    const arquivos = Array.isArray(doc) ? doc : doc ? [doc] : []
                                    return arquivos.map((arquivo: any, idx: number) => arquivo && (
                                        <div key={`${key}-${idx}`} className="flex items-center justify-between bg-white p-2 rounded border border-amber-100 shadow-sm">
                                            <div className="min-w-0">
                                                <span className="block text-[10px] font-bold text-amber-600 uppercase">
                                                    {DOCUMENTOS_ESTAGIO1_LABELS[key] || formatKey(key)}
                                                    {arquivos.length > 1 ? ` (${idx + 1}/${arquivos.length})` : ''}
                                                </span>
                                                <span className="text-sm text-gray-600 truncate block max-w-[200px]">{arquivo.nome}</span>
                                            </div>
                                            <div className="flex gap-1 shrink-0">
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="text-amber-700 border-amber-200 hover:bg-amber-50 h-8"
                                                    onClick={() => window.open(arquivo.url, '_blank')}
                                                >
                                                    Baixar
                                                </Button>
                                                {podeAjustarAnexos && (
                                                    <Button variant="outline" size="sm" title="Remover do chamado" className="text-red-600 border-red-200 hover:bg-red-50 h-8 w-8 p-0" onClick={() => removerAnexoAjuste(key, idx)}>
                                                        <XCircle size={14} />
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    ))
                                })}
                            </div>
                        </div>
                    )}

                    {/* AJUSTE DE ANEXOS COM A NOVA LOCAÇÃO DEVOLVIDA (ticket #2484) */}
                    {podeAjustarAnexos && (
                        <div className="mt-4 p-4 bg-orange-50 border border-orange-200 rounded space-y-3">
                            <p className="text-sm font-bold text-orange-800 uppercase flex items-center gap-2"><UploadCloud size={16}/> Ajustar anexos</p>
                            <p className="text-xs text-orange-900">
                                O chamado está devolvido: substitua os anexos incorretos ou inclua os que faltam (use o <XCircle size={12} className="inline"/> para tirar um arquivo errado). Depois, a área da fase reabre o chamado.
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
                                <div>
                                    <Label className="text-xs">Tipo de documento</Label>
                                    <Select value={slotAjuste} onValueChange={setSlotAjuste}>
                                        <SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="geral">Arquivos anexados (geral)</SelectItem>
                                            {slotsEstagio1.map(slot => (
                                                <SelectItem key={slot} value={slot}>{DOCUMENTOS_ESTAGIO1_LABELS[slot] || formatKey(slot)}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="md:col-span-2 flex gap-2">
                                    <Input type="file" multiple className="bg-white cursor-pointer" onChange={e => setArquivosAjuste(Array.from(e.target.files || []))} />
                                    <Button onClick={adicionarAnexosAjuste} disabled={arquivosAjuste.length === 0 || salvandoAnexos} className="bg-orange-600 hover:bg-orange-700 text-white shrink-0">
                                        {salvandoAnexos ? 'Enviando...' : 'Adicionar'}
                                    </Button>
                                </div>
                            </div>
                            {(ticket.custom_data?.ajustes_anexos || []).length > 0 && (
                                <ul className="text-[11px] text-orange-800 space-y-0.5">
                                    {ticket.custom_data.ajustes_anexos.map((a: any, i: number) => (
                                        <li key={i}>{new Date(a.data).toLocaleString('pt-BR')} — {a.usuario}: {a.descricao}</li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}

                </CardContent>
            </Card>

            {/* ACOMPANHAMENTO DA COTAÇÃO (COMPRA / COTAÇÃO) */}
            {isCompraCotacao && (acompanhamento.length > 0 || (ticketAtivo && podeAgirNaFase('Compras'))) && (
                <Card>
                    <CardHeader>
                        <CardTitle>Acompanhamento da Cotação</CardTitle>
                        <CardDescription>Onde está sendo cotado, fornecedores consultados, retornos pendentes...</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        {acompanhamento.length === 0 && (
                            <p className="text-sm text-gray-400">Nenhuma observação registrada ainda.</p>
                        )}
                        {acompanhamento.map((nota: any, idx: number) => (
                            <div key={idx} className="bg-gray-50 p-3 rounded border">
                                <p className="text-sm whitespace-pre-wrap break-words">{nota.texto}</p>
                                <p className="text-[11px] text-gray-500 mt-1 flex items-center gap-1 font-semibold">
                                    <User size={12}/> {nota.autor} — {new Date(nota.data).toLocaleString('pt-BR')}
                                </p>
                            </div>
                        ))}
                        {ticketAtivo && podeAgirNaFase('Compras') && (
                            <div className="space-y-2 pt-2">
                                <Textarea
                                    value={novaNotaAcompanhamento}
                                    onChange={e => setNovaNotaAcompanhamento(e.target.value)}
                                    placeholder="Ex: Cotando com Fornecedor X e Y, aguardando retorno do Z..."
                                />
                                <div className="flex justify-end">
                                    <Button onClick={adicionarNotaAcompanhamento} disabled={!novaNotaAcompanhamento.trim()} className="bg-black text-white hover:bg-gray-800">
                                        Adicionar Observação
                                    </Button>
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>
            )}

            <div className="flex gap-4 justify-end mt-6 border-t pt-6">
                {ticket.status !== 'resolvido' && ticket.status !== 'devolvida' && (
                    <>
                        <Button variant="outline" onClick={() => { setFaseDevolucao(String(Math.max(faseAtual - 1, 1))); setReturnModalOpen(true) }} className="border-orange-200 text-orange-700 hover:bg-orange-50 hover:text-orange-800 gap-2">
                            <Undo2 size={16} /> Devolver Tudo
                        </Button>
                        
                        {todosItens.length === 0 && !isNovaLocacao && (
                            isDevolucaoLocacao ? (
                                faseAtual === 1 ? (
                                    <Button onClick={confirmarAvancoFase} className="bg-amber-600 hover:bg-amber-700 text-white gap-2 font-bold shadow-md">
                                        <CheckCircle2 size={16} /> Validar Gestão de Contrato (Avançar para Fase 2)
                                    </Button>
                                ) : (
                                    <Button onClick={handleOpenGlobalResolve} className="bg-blue-600 hover:bg-blue-700 text-white gap-2 font-bold shadow-md">
                                        <UploadCloud size={16} /> Anexar Documento e Concluir Devolução
                                    </Button>
                                )
                            ) : isReembolso ? (
                                ticket.status === 'em_andamento' && podeAgirNaFase(REEMBOLSO_SETORES) ? (
                                    <Button onClick={handleOpenGlobalResolve} className="bg-indigo-600 hover:bg-indigo-700 text-white gap-2 font-bold">
                                        <CheckCircle2 size={16} /> Concluir Reembolso
                                    </Button>
                                ) : null
                            ) : (
                                <Button onClick={handleOpenGlobalResolve} className="bg-green-600 hover:bg-green-700 text-white gap-2">
                                    <CheckCircle2 size={16} /> Resolver Solicitação
                                </Button>
                            )
                        )}
                    </>
                )}
            </div>
        </div>
      </div>

      {/* CORREÇÃO DE STATUS (SÓ ADMIN, ticket #2485) */}
      {isAdmin && (
          <Card className="border-dashed">
              <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2"><RotateCcw size={16}/> Corrigir status (admin)</CardTitle>
                  <CardDescription>Use para desfazer uma finalização ou devolução feita por engano{isNovaLocacao ? ', ou mudar a fase da locação' : ''}.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                  <div className={`grid grid-cols-1 ${isNovaLocacao ? 'md:grid-cols-2' : ''} gap-3`}>
                      <div>
                          <Label>Novo status</Label>
                          <Select value={statusCorrecao} onValueChange={setStatusCorrecao}>
                              <SelectTrigger><SelectValue placeholder="Escolha..." /></SelectTrigger>
                              <SelectContent>
                                  {STATUS_CORRECAO.map(s => <SelectItem key={s.valor} value={s.valor}>{s.label}</SelectItem>)}
                              </SelectContent>
                          </Select>
                      </div>
                      {isNovaLocacao && (
                          <div>
                              <Label>Fase (opcional)</Label>
                              <Select value={faseCorrecao} onValueChange={setFaseCorrecao}>
                                  <SelectTrigger><SelectValue placeholder={`Manter fase ${faseAtual}`} /></SelectTrigger>
                                  <SelectContent>
                                      {NOVA_LOCACAO_STAGES.map(s => <SelectItem key={s.fase} value={String(s.fase)}>{s.fase}. {s.label}</SelectItem>)}
                                  </SelectContent>
                              </Select>
                          </div>
                      )}
                  </div>
                  <div>
                      <Label>Motivo da correção *</Label>
                      <Input value={motivoCorrecao} onChange={e => setMotivoCorrecao(e.target.value)} placeholder="Ex: finalizado por engano" />
                  </div>
                  <div className="flex justify-end">
                      <Button onClick={aplicarCorrecaoStatus} disabled={!statusCorrecao || !motivoCorrecao.trim()} className="bg-black text-white hover:bg-gray-800">
                          Aplicar correção
                      </Button>
                  </div>
                  {(ticket.custom_data?.correcoes_status || []).length > 0 && (
                      <ul className="text-[11px] text-gray-500 space-y-0.5 border-t pt-2">
                          {ticket.custom_data.correcoes_status.map((c: any, i: number) => (
                              <li key={i}>
                                  {new Date(c.data).toLocaleString('pt-BR')} — {c.usuario}: {c.de} → {c.para}
                                  {c.fase_para ? ` (fase ${c.fase_de} → ${c.fase_para})` : ''} — &quot;{c.motivo}&quot;
                              </li>
                          ))}
                      </ul>
                  )}
              </CardContent>
          </Card>
      )}

      {/* HISTÓRICO DO PROCESSO (NOVA LOCAÇÃO) */}
      {isNovaLocacao && <HistoricoEstagiosTimeline historico={ticket.custom_data?.historico_estagios} />}

      {/* MODAL 1: BAIXA DE ITEM */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
            <DialogHeader><DialogTitle>Baixar Item</DialogTitle></DialogHeader>
            <div className="py-4 space-y-4">
                {ticket?.category === 'Cotação' ? (
                    <div><Label>Preço Fechado</Label><Input value={resolutionData.valor} onChange={e => setResolutionData({...resolutionData, valor: e.target.value})} /></div>
                ) : ticket?.category === 'Compra' ? (
                    <div className="grid gap-4">
                        <div><Label>O.C.</Label><Input value={resolutionData.oc} onChange={e => setResolutionData({...resolutionData, oc: e.target.value})} /></div>
                        <div><Label>Previsão</Label><Input type="date" value={resolutionData.previsao} onChange={e => setResolutionData({...resolutionData, previsao: e.target.value})} /></div>
                    </div>
                ) : (
                    <div><Label>Observação</Label><Input value={resolutionData.valor} onChange={e => setResolutionData({...resolutionData, valor: e.target.value})} /></div>
                )}
                <div className="border-t pt-4 mt-2">
                    <Label className="flex items-center gap-2 mb-2 text-blue-800 font-bold text-xs uppercase"><UploadCloud size={14}/> Anexar Comprovante (Opcional)</Label>
                    <Input type="file" className="cursor-pointer" onChange={e => setArquivoBaixa(e.target.files?.[0] || null)} />
                </div>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setModalOpen(false)}>Cancelar</Button>
                <Button onClick={confirmarBaixaItem} className="bg-black text-white">Confirmar Baixa</Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 2: DEVOLUÇÃO DE ITEM */}
      <Dialog open={modalItemReturnOpen} onOpenChange={setModalItemReturnOpen}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle className="text-red-600 flex items-center gap-2">
                    <XCircle size={20}/> Devolver Item Específico
                </DialogTitle>
                <DialogDescription>Este item será marcado como devolvido, mas o restante do chamado continuará.</DialogDescription>
            </DialogHeader>
            <div className="py-4">
                <Label>Motivo da Devolução do Item</Label>
                <Textarea 
                    value={itemReturnReason} 
                    onChange={e => setItemReturnReason(e.target.value)} 
                    placeholder="Ex: Item indisponível; Especificação incorreta..."
                />
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setModalItemReturnOpen(false)}>Cancelar</Button>
                <Button onClick={confirmarDevolucaoItem} className="bg-red-600 hover:bg-red-700 text-white">Confirmar Devolução</Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 3: RESOLUÇÃO GLOBAL / FASE 2 */}
      <Dialog open={globalResolveModalOpen} onOpenChange={setGlobalResolveModalOpen}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle>
                    {isDevolucaoLocacao ? "Fase 2: Faturamento - Lançar Documento"
                    : isReembolso ? "Fase 2: Concluir Reembolso"
                    : "Finalizar Solicitação"}
                </DialogTitle>
            </DialogHeader>
            <div className="py-4 space-y-4">
                {isReembolso && ticket?.custom_data?.doc_referencia_nf && (
                    <div className="bg-indigo-50 border border-indigo-200 rounded p-3 text-sm text-indigo-800 flex items-center gap-2">
                        <Paperclip size={14}/> NF de referência registrada na Fase 1: <span className="font-bold">{ticket.custom_data.doc_referencia_nf.nome}</span>
                    </div>
                )}
                {isEmissaoDeLocacao && (
                    <div className="bg-purple-50 border border-purple-200 rounded p-3 space-y-2">
                        <p className="text-xs font-bold text-purple-800 uppercase">
                            Emissão da locação #{ticket.custom_data.locacao_ticket_id}
                        </p>
                        <div>
                            <Label className="font-bold">Nº da NF de Remessa *</Label>
                            <Input value={numeroNfRemessa} onChange={e => setNumeroNfRemessa(e.target.value)} placeholder="Número da NF emitida" />
                        </div>
                        <p className="text-[11px] text-purple-700">
                            Ao concluir, o número volta automaticamente para o chamado de locação e libera o carregamento para a Frota.
                        </p>
                    </div>
                )}
                <div><Label>Observações</Label><Textarea value={obsGlobal} onChange={e => setObsGlobal(e.target.value)} /></div>
                <div className="border-t pt-4 mt-2">
                    <Label className="flex items-center gap-2 mb-2 text-green-800 font-bold text-xs uppercase">
                        <UploadCloud size={14}/> Anexar Arquivo Final
                    </Label>
                    <Input type="file" onChange={e => setArquivoGlobal(e.target.files?.[0] || null)} />
                    <p className="text-[11px] text-gray-500 mt-1">Opcional — anexe o comprovante se achar necessário.</p>
                </div>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setGlobalResolveModalOpen(false)}>Cancelar</Button>
                <Button onClick={confirmarResolucaoGlobal} className="bg-green-600 text-white hover:bg-green-700">Concluir</Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 5: REGISTRO DE NF (FASE 1 REEMBOLSO) */}
      <Dialog open={registroNFModalOpen} onOpenChange={setRegistroNFModalOpen}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle className="text-amber-700 flex items-center gap-2">
                    <Paperclip size={18}/> Registrar Nota Fiscal de Referência
                </DialogTitle>
                <DialogDescription>Selecione qual dos anexos é a NF deste reembolso. O chamado avançará para a Fase 2.</DialogDescription>
            </DialogHeader>
            <div className="py-4 space-y-4">
                <div>
                    <Label className="mb-2 block font-bold text-amber-800 text-xs uppercase">Qual anexo é a NF de referência? *</Label>
                    <Select value={docNFIdx} onValueChange={setDocNFIdx}>
                        <SelectTrigger>
                            <SelectValue placeholder="Selecione o anexo correspondente à NF" />
                        </SelectTrigger>
                        <SelectContent>
                            {listaExibicao.map((anexo: any, idx: number) => (
                                <SelectItem key={idx} value={String(idx)}>{anexo.nome}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {listaExibicao.length === 0 && (
                        <p className="text-[11px] text-red-500 font-bold mt-1">Nenhum anexo encontrado neste chamado. O solicitante deve ter anexado o documento na abertura.</p>
                    )}
                </div>
                <div>
                    <Label>Observações (opcional)</Label>
                    <Textarea value={obsRegistroNF} onChange={e => setObsRegistroNF(e.target.value)} placeholder="Ex: NF conferida, valor conforme solicitação..." />
                </div>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setRegistroNFModalOpen(false)}>Cancelar</Button>
                <Button onClick={confirmarRegistroNF} className="bg-amber-600 hover:bg-amber-700 text-white font-bold">
                    <CheckCircle2 size={16} className="mr-1"/> Registrar NF e Avançar
                </Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 4: DEVOLUÇÃO GLOBAL */}
      <Dialog open={returnModalOpen} onOpenChange={setReturnModalOpen}>
        <DialogContent>
            <DialogHeader><DialogTitle>Devolver Solicitação Inteira</DialogTitle></DialogHeader>
            <div className="py-4 space-y-4">
                {isNovaLocacao && (
                    <div>
                        <Label>Devolver para qual fase?</Label>
                        <Select value={faseDevolucao} onValueChange={setFaseDevolucao}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                                {NOVA_LOCACAO_STAGES.filter(s => s.fase <= faseAtual).map(s => (
                                    <SelectItem key={s.fase} value={String(s.fase)}>{s.fase}. {s.label} ({s.setor})</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <p className="text-xs text-gray-500 mt-1">A área dessa fase poderá corrigir os anexos e reabrir o chamado.</p>
                    </div>
                )}
                <Label>Motivo</Label><Textarea rows={4} value={returnReason} onChange={e => setReturnReason(e.target.value)}/>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setReturnModalOpen(false)}>Cancelar</Button>
                <Button onClick={confirmarDevolucaoGlobal} className="bg-orange-600 text-white">Confirmar</Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
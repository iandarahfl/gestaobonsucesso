# Download do relatório de internação do e-SUS Report.
# O caminho de login e exportação ainda está sendo mapeado: até lá, o e-SUS continua manual
# (salve o CSV na pasta de envio que o coletor envia).

$EsusPronto = $false

function Baixar-InternacaoEsus($Cfg, [string]$Senha, [string]$PastaDestino) {
    throw "download automático do e-SUS ainda não disponível nesta versão do coletor"
}
